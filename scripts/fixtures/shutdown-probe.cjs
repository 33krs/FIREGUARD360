if (process.env.FIREGUARD_TEST_ISOLATED !== "1") {
  throw new Error("An explicitly isolated test database is required");
}
// Fail unless the last line is reached: an event loop that empties early would
// otherwise exit as a success.
process.exitCode = 1;
const console = require("node:console");
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const { randomBytes, randomUUID } = require("node:crypto");
const fs = require("node:fs");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");
const { setTimeout: delay } = require("node:timers/promises");
const root = process.env.RUNTIME_DIR;
const { createDatabaseClient } = require(path.join(root, "common/database.js"));
// Organization code runs as the API's database user, which row-level security
// restricts; the owner above prepares and checks.
const appDb = createDatabaseClient(process.env.APP_DATABASE_URL);
const { createOutboxCipher } = require(
  path.join(
    root,
    "modules/organizaciones/infraestructura/outbox-encryption.js",
  ),
);
const { queueInvitation } = require(
  path.join(root, "modules/organizaciones/aplicacion/invitation-outbox.js"),
);
const { startSmtpServer } = require("./smtp-test-server.cjs");

const ORIGIN = "https://app.example.test";
const KEY = randomBytes(32).toString("base64");
const SMTP_PASSWORD = "shutdown-probe-password";

const newEmail = () => `${randomUUID()}@example.test`;

const freePort = () =>
  new Promise((resolve) => {
    const server = net.createServer();
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });

async function until(condition, label) {
  const end = Date.now() + 15000;
  while (!(await condition())) {
    assert.ok(Date.now() < end, `timed out waiting for ${label}`);
    await delay(50);
  }
}

const servers = [];

/** Runs the real main.js with login and returns once it answers. */
async function startServer(env = {}) {
  const port = await freePort();
  const server = spawn(process.execPath, [path.join(root, "main.js")], {
    env: {
      ...process.env,
      APP_PUBLIC_URL: `${ORIGIN}/`,
      TRUSTED_PROXIES: "127.0.0.1",
      HOST: "127.0.0.1",
      PORT: String(port),
      ...env,
    },
    stdio: "inherit",
  });
  servers.push(server);
  const exited = new Promise((resolve) =>
    server.once("exit", (code, signal) => resolve({ code, signal })),
  );
  await until(
    () =>
      globalThis
        .fetch(`http://127.0.0.1:${port}/api/v1/salud`, {
          headers: { connection: "close" },
        })
        .then(
          () => true,
          () => false,
        ),
    "the server",
  );
  const exitWithin = (ms) =>
    Promise.race([exited, delay(ms, "still running", { ref: false })]);
  return { server, port, exitWithin };
}

const CLEAN_EXIT = { code: 0, signal: null };

(async () => {
  // A connection that never completes a request does not hold the exit.
  const smtp = await startSmtpServer(SMTP_PASSWORD);
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "fireguard-page-"));
  const certificate = path.join(scratch, "ca.pem");
  fs.writeFileSync(certificate, smtp.credentials.cert);
  const sending = {
    INVITATION_OUTBOX_ENCRYPTION_KEY: KEY,
    SMTP_HOST: "127.0.0.1",
    SMTP_PORT: String(smtp.port),
    SMTP_SECURE: "true",
    SMTP_USER: "mailer",
    SMTP_PASSWORD,
    SMTP_FROM: "no-reply@example.test",
    NODE_EXTRA_CA_CERTS: certificate,
  };
  const db = createDatabaseClient(process.env.DATABASE_URL);
  const mute = net.createServer((socket) => socket.on("error", () => {}));
  try {
    const open = await startServer();
    const silent = net.connect(open.port, "127.0.0.1");
    silent.on("error", () => {});
    await new Promise((resolve) => silent.once("connect", resolve));
    await delay(200);
    open.server.kill("SIGTERM");
    assert.deepEqual(await open.exitWithin(10000), CLEAN_EXIT);
    silent.destroy();

    // A restart waits for the send in progress and records it.
    const organization = await db.organization.create({
      data: { name: "page" },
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
    for (const signal of ["SIGTERM", "SIGINT"]) {
      // Earlier probes leave queued rows encrypted with their own keys.
      await db.invitationOutbox.deleteMany({});
      const email = newEmail();
      await queueInvitation(appDb, createOutboxCipher(KEY), {
        organizationId: organization.id,
        email,
        role: "Consulta",
        invitedByAccountId: admin.id,
      });
      smtp.state.slow.add(email);
      const received = smtp.state.data;
      const running = await startServer(sending);
      await until(() => smtp.state.data > received, `the send (${signal})`);
      const delivered = () =>
        smtp.state.mails.some((mail) => mail.to.includes(email));
      assert.equal(delivered(), false);
      running.server.kill(signal);
      // A forwarder such as pnpm delivers the same signal twice at once.
      await delay(20);
      running.server.kill(signal);
      assert.deepEqual(await running.exitWithin(10000), CLEAN_EXIT);
      assert.equal(delivered(), true, signal);
      const row = await db.invitationOutbox.findFirstOrThrow({
        where: { invitation: { emailCanonical: email } },
      });
      assert.ok(row.sentAt, signal);
      assert.equal(row.claimedAt, null);
    }

    // A database that never answers cannot hold the exit for ever.
    await new Promise((resolve) => mute.listen(0, "127.0.0.1", resolve));
    const waiting = await startServer({
      ...sending,
      APP_DATABASE_URL: `postgresql://u:p@127.0.0.1:${mute.address().port}/db`,
    });
    waiting.server.kill("SIGTERM");
    assert.equal(await waiting.exitWithin(1000), "still running");
    // Later signals do not cut the stop short: only the time limit does.
    waiting.server.kill("SIGINT");
    waiting.server.kill("SIGTERM");
    assert.equal(await waiting.exitWithin(15000), "still running");
    assert.deepEqual(await waiting.exitWithin(20000), {
      code: 1,
      signal: null,
    });
    console.log(
      "PASS stopping with open connections, a send and a mute database",
    );
    process.exitCode = 0;
  } finally {
    for (const server of servers) server.kill("SIGKILL");
    mute.close();
    smtp.server.close();
    fs.rmSync(scratch, { recursive: true, force: true });
    await db.$disconnect();
    await appDb.$disconnect();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
