if (process.env.FIREGUARD_TEST_ISOLATED !== "1") {
  throw new Error("An explicitly isolated test database is required");
}
// Fail unless the last line is reached: an event loop that empties early would
// otherwise exit as a success.
process.exitCode = 1;
const console = require("node:console");
const assert = require("node:assert/strict");
const { createHash, randomBytes, randomUUID } = require("node:crypto");
const path = require("node:path");
const { setTimeout: delay } = require("node:timers/promises");
const root = process.env.RUNTIME_DIR;
const { createApp } = require(path.join(root, "app.js"));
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
const { hashPassword } = require(
  path.join(root, "modules/identidad/infraestructura/password.js"),
);

const ORIGIN = "https://app.example.test";
const KEY = randomBytes(32).toString("base64");
const PASSWORD = "a long enough password";
const ROUTE = "/invitations/accept-existing";

const newEmail = () => `${randomUUID()}@example.test`;

/** Run against the real application, with or without login. */
async function withApp(publicUrl, use) {
  if (publicUrl) process.env.APP_PUBLIC_URL = publicUrl;
  else delete process.env.APP_PUBLIC_URL;
  // A trusted proxy lets each request below act as its own client address.
  process.env.TRUSTED_PROXIES = "127.0.0.1";
  delete process.env.INVITATION_OUTBOX_ENCRYPTION_KEY;
  const app = await createApp();
  await app.listen(0, "127.0.0.1");
  const api = `http://127.0.0.1:${app.getHttpServer().address().port}/api/v1`;
  let clients = 0;
  const post = (
    route,
    body,
    {
      client = `203.0.113.${(clients += 1)}`,
      origin = ORIGIN,
      type = "application/json",
    } = {},
  ) =>
    globalThis.fetch(`${api}${route}`, {
      method: "POST",
      headers: {
        "content-type": type,
        "x-forwarded-for": client,
        ...(origin && { origin }),
      },
      body: JSON.stringify(body),
    });
  try {
    await use(post);
  } finally {
    await app.close();
  }
}

async function answers(response, status, message) {
  assert.equal(response.status, status);
  if (message) assert.equal((await response.json()).message, message);
}

(async () => {
  const db = createDatabaseClient(process.env.DATABASE_URL);
  try {
    const cipher = createOutboxCipher(KEY);
    const admin = await db.account.create({
      data: { emailCanonical: newEmail() },
    });
    const { id: organizationId } = await db.organization.create({
      data: { name: "password" },
    });
    await db.user.create({
      data: { organizationId, accountId: admin.id, role: "Administrador" },
    });
    const passwordHash = await hashPassword(PASSWORD);
    const account = (hash = passwordHash) =>
      db.account.create({
        data: { emailCanonical: newEmail(), passwordHash: hash },
      });
    /** An invitation with the token its email would carry. */
    const invite = async (email) => {
      await queueInvitation(appDb, cipher, {
        organizationId,
        email,
        role: "Operador",
        invitedByAccountId: admin.id,
      });
      const row = await db.invitation.findFirstOrThrow({
        where: { organizationId, emailCanonical: email },
        include: { outbox: true },
      });
      return {
        id: row.id,
        email,
        token: cipher.decrypt(row.outbox.encryptedToken, row.id),
      };
    };
    const membership = (accountId) =>
      db.user.findFirst({ where: { organizationId, accountId } });
    const failures = async (email) =>
      (
        await db.loginAttempt.findUnique({
          where: {
            identityHash: createHash("sha256").update(email).digest("hex"),
          },
        })
      )?.failures ?? 0;

    const member = await account();
    const stranger = await account(await hashPassword("another password"));
    const joined = await account();
    const locked = await account();
    const lockedByLogin = await account();
    const late = await account();
    const passwordless = await account(null);
    const [toMember, toNobody, toPasswordless, toJoined] = [
      await invite(member.emailCanonical),
      await invite(newEmail()),
      await invite(passwordless.emailCanonical),
      await invite(joined.emailCanonical),
    ];
    const [toLocked, toLockedByLogin, expired] = [
      await invite(locked.emailCanonical),
      await invite(lockedByLogin.emailCanonical),
      await invite(late.emailCanonical),
    ];
    await db.user.create({
      data: { organizationId, accountId: joined.id, role: "Consulta" },
    });
    await db.invitation.update({
      where: { id: expired.id },
      data: { expiresAt: new Date(Date.now() - 60_000) },
    });

    await withApp(`${ORIGIN}/`, async (post) => {
      const join = (
        invitation,
        password = PASSWORD,
        { extra, ...options } = {},
      ) =>
        post(ROUTE, { token: invitation.token, password, ...extra }, options);

      // The same request checks as the other route that takes a password.
      await answers(await join(toMember, PASSWORD, { origin: null }), 403);
      await answers(
        await join(toMember, PASSWORD, { origin: "https://evil.test" }),
        403,
      );
      await answers(
        await join(toMember, PASSWORD, { type: "text/plain" }),
        415,
      );
      await answers(await join(toMember, 12345678), 400, "Invalid request");
      await answers(
        await post(ROUTE, { password: PASSWORD }),
        400,
        "Invalid request",
      );

      // An unusable invitation is refused before the password is looked at.
      for (const token of ["nope", randomBytes(32).toString("base64url")])
        await answers(
          await post(ROUTE, { token, password: "wrong" }),
          400,
          "Invitation failed",
        );
      await answers(await join(expired, "wrong"), 400, "Invitation failed");
      assert.equal(await failures(expired.email), 0);

      // A wrong password, no account and no password look the same, and count.
      for (const [invitation, password] of [
        [toMember, "wrong"],
        [toNobody, PASSWORD],
        [toPasswordless, PASSWORD],
      ]) {
        await answers(
          await join(invitation, password),
          401,
          "Invalid credentials",
        );
        assert.equal(await failures(invitation.email), 1);
      }
      // The account is the invited one, whatever the request says.
      await answers(
        await join(toMember, "another password", {
          extra: { email: stranger.emailCanonical },
        }),
        401,
      );
      assert.equal(await failures(member.emailCanonical), 2);
      assert.equal(await membership(member.id), null);

      // The right password accepts, without any session.
      const accepted = await join(toMember);
      assert.equal(accepted.status, 200);
      assert.deepEqual(await accepted.json(), { accepted: true });
      assert.equal(accepted.headers.get("set-cookie"), null);
      assert.equal(
        await db.session.count({ where: { accountId: member.id } }),
        0,
      );
      assert.equal((await membership(member.id)).role, "Operador");
      assert.equal(await failures(member.emailCanonical), 0);
      const audit = await db.auditEvent.findFirstOrThrow({
        where: { entityId: toMember.id, action: "invitation.accepted" },
      });
      assert.equal(audit.actorAccountId, member.id);

      // Used once: afterwards the password is not even looked at.
      await answers(await join(toMember), 400, "Invitation failed");
      await answers(await join(toMember, "wrong"), 400, "Invitation failed");
      assert.equal(await failures(member.emailCanonical), 0);

      // Someone already a member changes nothing.
      await answers(await join(toJoined), 400, "Invitation failed");
      assert.equal((await membership(joined.id)).role, "Consulta");
      const untouched = await db.invitation.findUniqueOrThrow({
        where: { id: toJoined.id },
      });
      assert.equal(untouched.consumedAt, null);

      // The lockout is the one login uses, in both directions.
      const login = (email, password = PASSWORD) =>
        post("/login", { email, password });
      for (let i = 0; i < 5; i += 1)
        await answers(await join(toLocked, "wrong"), 401);
      await answers(await join(toLocked), 429);
      await answers(await login(locked.emailCanonical), 429);
      for (let i = 0; i < 5; i += 1)
        await answers(await login(lockedByLogin.emailCanonical, "wrong"), 401);
      await answers(await join(toLockedByLogin), 429);
      assert.equal(await membership(locked.id), null);
      assert.equal(await membership(lockedByLogin.id), null);

      // Parallel wrong passwords across both routes: only five are tried.
      const burst = await account();
      const toBurst = await invite(burst.emailCanonical);
      const statuses = await Promise.all(
        Array.from({ length: 12 }, async (_, i) => {
          const answer = await (i % 2
            ? join(toBurst, "wrong")
            : login(burst.emailCanonical, "wrong"));
          return answer.status;
        }),
      );
      assert.equal(statuses.filter((status) => status === 401).length, 5);
      assert.equal(statuses.filter((status) => status === 429).length, 7);

      // Revoked while the password is being checked: nothing is accepted.
      const slow = await account();
      const toSlow = await invite(slow.emailCanonical);
      let release;
      let ready;
      const gate = new Promise((resolve) => (release = resolve));
      const held = new Promise((resolve) => (ready = resolve));
      // Holding the account row makes the password check wait.
      const holder = db.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM "Account" WHERE id = ${slow.id}::uuid FOR NO KEY UPDATE`;
        ready();
        await gate;
      });
      await held;
      const pending = join(toSlow);
      await delay(300);
      await db.invitation.update({
        where: { id: toSlow.id },
        data: { expiresAt: new Date(Date.now() - 1000) },
      });
      release();
      await holder;
      await answers(await pending, 400, "Invitation failed");
      assert.equal(await membership(slow.id), null);

      // Five requests a minute for each client address.
      const guess = (client) =>
        post(ROUTE, { token: "nope", password: PASSWORD }, { client });
      for (let i = 0; i < 5; i += 1)
        await answers(await guess("198.51.100.1"), 400);
      await answers(await guess("198.51.100.1"), 429);
      await answers(await guess("198.51.100.2"), 400);
    });

    // Without login there is no such route.
    await withApp(undefined, async (post) => {
      await answers(await post(ROUTE, {}), 404);
    });
    console.log("PASS accepting with an existing account's password");
    process.exitCode = 0;
  } finally {
    await db.$disconnect();
    await appDb.$disconnect();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
