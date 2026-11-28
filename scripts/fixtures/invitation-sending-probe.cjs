if (process.env.FIREGUARD_TEST_ISOLATED !== "1") {
  throw new Error("An explicitly isolated test database is required");
}
const console = require("node:console");
const assert = require("node:assert/strict");
const { Buffer } = require("node:buffer");
const { execFileSync } = require("node:child_process");
const { randomBytes, randomUUID } = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const tls = require("node:tls");
const { setTimeout: delay } = require("node:timers/promises");
const root = process.env.RUNTIME_DIR;
const { createApp } = require(path.join(root, "app.js"));
const { createDatabaseClient } = require(path.join(root, "database.js"));
const { createOutboxCipher } = require(path.join(root, "outbox-encryption.js"));
const { deliverInvitation } = require(
  path.join(root, "invitation-delivery.js"),
);
const { queueInvitation } = require(path.join(root, "invitation-outbox.js"));
const { revokeInvitation } = require(path.join(root, "pending-invitations.js"));
const { createSession } = require(path.join(root, "session-service.js"));

const ORIGIN = "https://app.example.test";
const KEY = randomBytes(32).toString("base64");
const SMTP_PASSWORD = "do-not-log-password";
const SMTP_NAMES = ["HOST", "PORT", "SECURE", "USER", "PASSWORD", "FROM"];

const newEmail = () => `${randomUUID()}@example.test`;

/** A certificate for 127.0.0.1 that only this process trusts. */
function testCertificate() {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "fireguard-smtp-"));
  try {
    const key = path.join(directory, "key.pem");
    const cert = path.join(directory, "cert.pem");
    execFileSync(
      "openssl",
      [
        ...["req", "-x509", "-nodes", "-days", "1"],
        ...["-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:prime256v1"],
        ...["-subj", "/CN=127.0.0.1"],
        ...["-addext", "subjectAltName=IP:127.0.0.1"],
        ...["-keyout", key, "-out", cert],
      ],
      { stdio: "ignore" },
    );
    return { key: fs.readFileSync(key), cert: fs.readFileSync(cert, "utf8") };
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
}

/** Just enough SMTP over TLS to receive mail. */
async function smtpServer(credentials) {
  const state = { mails: [], rejected: new Set(), slow: new Set(), data: 0 };
  const server = tls.createServer(credentials, (socket) => {
    let buffer = "";
    let lines = null;
    let envelope = { to: [] };
    let login;
    const reply = (text) => socket.write(`${text}\r\n`);
    const address = (line) => line.slice(line.indexOf("<") + 1).split(">")[0];
    const command = async (line) => {
      if (lines) {
        if (line !== ".") return lines.push(line.replace(/^\./, ""));
        const raw = lines.join("\r\n");
        lines = null;
        state.data += 1;
        if (envelope.to.some((to) => state.slow.has(to))) await delay(1500);
        state.mails.push({ ...envelope, login, raw });
        return reply("250 queued");
      }
      const verb = line.split(" ")[0].toUpperCase();
      if (verb === "EHLO") {
        return reply(
          state.hideAuth ? "250 test" : "250-test\r\n250 AUTH PLAIN",
        );
      }
      if (verb === "AUTH") {
        const [, user, password] = Buffer.from(line.split(" ")[2], "base64")
          .toString("utf8")
          .split("\0");
        login = { user, password };
        return reply(password === SMTP_PASSWORD ? "235 ok" : "535 no");
      }
      if (verb === "MAIL") envelope = { from: address(line), to: [] };
      if (verb === "RCPT") {
        const to = address(line);
        if (state.rejected.has(to)) return reply(`550 ${to} is unknown`);
        envelope.to.push(to);
      }
      if (verb === "DATA") {
        lines = [];
        return reply("354 go on");
      }
      if (verb === "QUIT") return socket.end("221 bye\r\n");
      return reply("250 ok");
    };
    socket.setEncoding("utf8");
    socket.on("error", () => {});
    socket.on("data", (chunk) => {
      buffer += chunk;
      let end;
      while ((end = buffer.indexOf("\r\n")) >= 0) {
        const line = buffer.slice(0, end);
        buffer = buffer.slice(end + 2);
        command(line);
      }
    });
    reply("220 test");
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { state, port: server.address().port, server };
}

const bytes = (text) =>
  Buffer.from(
    text.replace(/=([0-9A-F]{2})/g, (_, hex) =>
      String.fromCharCode(parseInt(hex, 16)),
    ),
    "latin1",
  ).toString("utf8");

/** Decode the subject and the plain-text body of a received message. */
function readMail(raw) {
  const split = raw.indexOf("\r\n\r\n");
  const headers = raw.slice(0, split).replace(/\r\n[ \t]+/g, " ");
  const body = raw.slice(split + 4);
  const header = (name) =>
    new RegExp(`^${name}: (.*)$`, "im").exec(headers)?.[1] ?? "";
  const subject = header("Subject")
    .replace(/\?=\s+=\?/g, "?==?")
    .replace(/=\?UTF-8\?([QB])\?([^?]*)\?=/gi, (_, kind, value) =>
      kind.toUpperCase() === "B"
        ? Buffer.from(value, "base64").toString("utf8")
        : bytes(value.replace(/_/g, " ")),
    );
  const encoding = header("Content-Transfer-Encoding").toLowerCase();
  const text =
    encoding === "base64"
      ? Buffer.from(body, "base64").toString("utf8")
      : encoding === "quoted-printable"
        ? bytes(body.replace(/=\r\n/g, ""))
        : body;
  return {
    type: header("Content-Type"),
    subject,
    text: text.replace(/\r\n/g, "\n"),
  };
}

async function until(read, label, limit = 15000) {
  const end = Date.now() + limit;
  for (;;) {
    const value = await read();
    if (value) return value;
    assert.ok(Date.now() < end, `timed out waiting for ${label}`);
    await delay(50);
  }
}

/** Run with the application clock shifted away from the database clock. */
async function withClock(offset, run) {
  const RealDate = globalThis.Date;
  globalThis.Date = class extends RealDate {
    constructor(...args) {
      super(...(args.length ? args : [RealDate.now() + offset]));
    }
    static now() {
      return RealDate.now() + offset;
    }
  };
  try {
    return await run();
  } finally {
    globalThis.Date = RealDate;
  }
}

/** Run against the real application with exactly these SMTP settings. */
async function withApp(smtp, use) {
  process.env.APP_PUBLIC_URL = `${ORIGIN}/`;
  process.env.TRUSTED_PROXIES = "127.0.0.1";
  process.env.INVITATION_OUTBOX_ENCRYPTION_KEY = KEY;
  for (const name of SMTP_NAMES) {
    if (smtp?.[name] === undefined) delete process.env[`SMTP_${name}`];
    else process.env[`SMTP_${name}`] = smtp[name];
  }
  const app = await createApp();
  await app.listen(0, "127.0.0.1");
  let open = true;
  const close = async () => {
    if (!open) return;
    open = false;
    await app.close();
  };
  try {
    await use(
      `http://127.0.0.1:${app.getHttpServer().address().port}/api/v1`,
      close,
    );
  } finally {
    await close();
  }
}

(async () => {
  const written = [];
  for (const stream of [process.stdout, process.stderr]) {
    const write = stream.write.bind(stream);
    stream.write = (chunk, ...rest) => {
      written.push(String(chunk));
      return write(chunk, ...rest);
    };
  }
  const output = () => written.join("");
  const credentials = testCertificate();
  tls.setDefaultCACertificates([
    ...tls.getCACertificates("default"),
    credentials.cert,
  ]);
  const smtp = await smtpServer(credentials);
  const settings = {
    HOST: "127.0.0.1",
    PORT: String(smtp.port),
    SECURE: "true",
    USER: "mailer",
    PASSWORD: SMTP_PASSWORD,
    FROM: "no-reply@example.test",
  };
  const db = createDatabaseClient(process.env.DATABASE_URL);
  const cipher = createOutboxCipher(KEY);
  const tokens = [];
  try {
    // Earlier probes leave queued rows encrypted with their own keys.
    await db.invitationOutbox.deleteMany({});
    const organization = await db.organization.create({
      data: { name: "Brigada Central" },
    });
    const admin = await db.account.create({
      data: { emailCanonical: newEmail() },
    });
    await db.user.create({
      data: {
        organizationId: organization.id,
        accountId: admin.id,
        role: "Administrador",
      },
    });
    const cookie = `session=${await createSession(db, admin.id)}`;

    const queue = async (email = newEmail()) => {
      await queueInvitation(db, cipher, {
        organizationId: organization.id,
        email,
        role: "EncargadoMaterial",
        invitedByAccountId: admin.id,
      });
      const invitation = await db.invitation.findFirstOrThrow({
        where: { organizationId: organization.id, emailCanonical: email },
        include: { outbox: true },
      });
      tokens.push(
        cipher.decrypt(invitation.outbox.encryptedToken, invitation.id),
      );
      return { ...invitation, email, token: tokens.at(-1) };
    };
    const outbox = (invitation) =>
      db.invitationOutbox.findUniqueOrThrow({
        where: { invitationId: invitation.id },
      });
    const databaseNow = async () =>
      (await db.$queryRaw`SELECT clock_timestamp() AS now`)[0].now;
    const mailTo = (email) =>
      smtp.state.mails.find((mail) => mail.to.includes(email));
    const unsent = async (invitation) => {
      const row = await outbox(invitation);
      assert.equal(row.sentAt, null);
      assert.equal(row.attempts, 0);
      assert.equal(row.claimedAt, null);
      assert.equal(mailTo(invitation.email), undefined);
    };

    // Without complete SMTP settings the API starts and sends nothing.
    const first = await queue();
    for (const [partial, warning] of [
      [undefined, "missing SMTP_HOST"],
      [{ ...settings, SECURE: "do-not-log-secure" }, "invalid SMTP_SECURE"],
      [{ ...settings, PORT: "0x19" }, "invalid SMTP_PORT"],
      [{ ...settings, FROM: undefined }, "missing SMTP_FROM"],
      [{ ...settings, FROM: "do-not-log-from" }, "invalid SMTP_FROM"],
    ]) {
      written.length = 0;
      await withApp(partial, async (api) => {
        assert.equal((await globalThis.fetch(`${api}/salud`)).status, 200);
        await delay(500);
      });
      assert.match(
        output(),
        new RegExp(`Invitation sending disabled: ${warning}`),
      );
      assert.doesNotMatch(output(), /do-not-log/);
      await unsent(first);
    }

    await withApp(settings, async (api) => {
      // What was already queued goes out when the application starts.
      const mail = await until(() => mailTo(first.email), "the first mail");
      assert.deepEqual(mail.to, [first.email]);
      assert.equal(mail.from, settings.FROM);
      assert.deepEqual(mail.login, {
        user: settings.USER,
        password: settings.PASSWORD,
      });
      const { type, subject, text } = readMail(mail.raw);
      assert.match(type, /^text\/plain/);
      assert.equal(subject, "Invitación a Brigada Central en FireGuard360");
      assert.match(text, /Brigada Central/);
      assert.match(text, /Encargado de material/);
      const expires = new Intl.DateTimeFormat("es", {
        dateStyle: "long",
        timeStyle: "short",
        timeZone: "UTC",
      }).format(first.expiresAt);
      assert.ok(text.includes(`${expires} (UTC)`), text);
      const links = text.match(/https:\S+/g);
      assert.deepEqual(links, [`${ORIGIN}/invitacion#token=${first.token}`]);
      const sent = await until(
        async () => (await outbox(first)).sentAt && outbox(first),
        "the recorded delivery",
      );
      assert.equal(sent.attempts, 1);
      assert.equal(sent.claimedAt, null);

      // The token in the link creates the account.
      const accepted = await globalThis.fetch(`${api}/invitations/accept-new`, {
        method: "POST",
        headers: { "content-type": "application/json", origin: ORIGIN },
        body: JSON.stringify({
          token: new globalThis.URL(links[0]).hash.slice("#token=".length),
          password: "long enough password",
        }),
      });
      assert.equal(accepted.status, 200);
      assert.equal(
        await db.user.count({
          where: { account: { emailCanonical: first.email } },
        }),
        1,
      );

      // What is issued while the application runs goes out without a restart.
      const email = newEmail();
      const issued = await globalThis.fetch(
        `${api}/organizations/${organization.id}/invitations`,
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
            origin: ORIGIN,
            cookie,
          },
          body: JSON.stringify({ email, role: "Consulta" }),
        },
      );
      assert.equal(issued.status, 202);
      await until(() => mailTo(email), "a mail issued while running");
    });

    const mailer = {
      sent: [],
      async send(message) {
        this.sent.push(message.to);
      },
    };
    const deliver = () =>
      deliverInvitation(
        db,
        cipher,
        mailer,
        ({ email }) => ({ to: email, subject: "test", text: "test" }),
        (failure) => assert.fail(failure.reason),
      );

    // A revoked invitation never goes out, even with a slow application clock.
    const revoked = await queue();
    await db.invitationOutbox.update({
      where: { invitationId: revoked.id },
      data: { nextAttemptAt: new Date(Date.now() - 2 * 3_600_000) },
    });
    await revokeInvitation(db, {
      organizationId: organization.id,
      invitationId: revoked.id,
      revokedByAccountId: admin.id,
    });
    await withClock(-60_000, async () => {
      assert.equal(await deliver(), false);
    });
    assert.deepEqual(mailer.sent, []);

    // A new invitation goes out at once, even with a fast application clock.
    const ahead = await withClock(3_600_000, () => queue());
    assert.equal(await deliver(), true);
    assert.deepEqual(mailer.sent, [ahead.email]);
    mailer.sent.length = 0;

    // An interrupted send is retried after five minutes, not before.
    const interrupted = await queue();
    const claim = async (minutes) =>
      db.invitationOutbox.update({
        where: { invitationId: interrupted.id },
        data: {
          claimedAt: new Date((await databaseNow()) - minutes * 60_000),
        },
      });
    await claim(4);
    assert.equal(await deliver(), false);
    assert.deepEqual(mailer.sent, []);
    await claim(6);
    assert.equal(await deliver(), true);
    assert.deepEqual(mailer.sent, [interrupted.email]);
    const reclaimed = await outbox(interrupted);
    assert.ok(reclaimed.sentAt);
    assert.equal(reclaimed.claimedAt, null);

    // A late failure leaves the newer claim of a retried send alone.
    const outlived = await queue();
    let fail;
    let started;
    const sending = new Promise((resolve) => (started = resolve));
    const late = deliverInvitation(
      db,
      cipher,
      {
        send: () =>
          new Promise((_, reject) => {
            fail = reject;
            started();
          }),
      },
      ({ email }) => ({ to: email, subject: "test", text: "test" }),
      () => {},
    );
    await sending;
    const newer = new Date((await databaseNow()).getTime() + 1000);
    await db.invitationOutbox.update({
      where: { invitationId: outlived.id },
      data: { claimedAt: newer },
    });
    fail(new Error("late"));
    assert.equal(await late, true);
    const kept = await outbox(outlived);
    assert.deepEqual(kept.claimedAt, newer);
    assert.equal(kept.attempts, 0);

    // No mail leaves unauthenticated when the server does not offer AUTH.
    const hidden = await queue();
    smtp.state.hideAuth = true;
    await withApp(settings, async () => {
      await until(async () => (await outbox(hidden)).attempts === 1, "AUTH");
    });
    smtp.state.hideAuth = false;
    assert.equal(mailTo(hidden.email)?.login?.user, settings.USER);

    // A failed send is logged without the address, token or password.
    const failures = async (invitation, smtpSettings, reason) => {
      written.length = 0;
      await withApp(smtpSettings, async () => {
        await until(
          async () => (await outbox(invitation)).attempts === 1,
          `the failure ${reason}`,
        );
      });
      const row = await outbox(invitation);
      assert.equal(row.sentAt, null);
      assert.equal(row.claimedAt, null);
      const wait = row.nextAttemptAt - (await databaseNow());
      assert.ok(wait > 30_000 && wait <= 60_000, `retry in ${wait} ms`);
      assert.match(
        output(),
        new RegExp(`Invitation ${invitation.id} was not sent: ${reason}`),
      );
      for (const secret of [invitation.email, invitation.token]) {
        assert.ok(!output().includes(secret), `logged ${secret}`);
      }
      assert.doesNotMatch(output(), /do-not-log/);
    };
    await failures(
      await queue(),
      { ...settings, PASSWORD: "do-not-log-wrong" },
      "EAUTH 535",
    );
    const unknown = await queue();
    smtp.state.rejected.add(unknown.email);
    await failures(unknown, settings, "EENVELOPE 550");

    // Closing waits for the send in progress and records it.
    const slow = await queue();
    smtp.state.slow.add(slow.email);
    const received = smtp.state.data;
    await withApp(settings, async (api, close) => {
      await until(() => smtp.state.data > received, "the slow send");
      assert.equal(mailTo(slow.email), undefined);
      await close();
      assert.ok(mailTo(slow.email));
      const row = await outbox(slow);
      assert.ok(row.sentAt);
      assert.equal(row.claimedAt, null);
    });
    for (const token of tokens) assert.ok(!output().includes(token));
    console.log(
      "PASS sending, link, disabled settings, revocation, reclaim, safe logs and shutdown",
    );
  } finally {
    smtp.server.close();
    await db.$disconnect();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
