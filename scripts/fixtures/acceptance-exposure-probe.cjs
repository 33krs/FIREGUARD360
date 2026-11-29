if (process.env.FIREGUARD_TEST_ISOLATED !== "1") {
  throw new Error("An explicitly isolated test database is required");
}
const assert = require("node:assert/strict");
const { randomBytes, randomUUID } = require("node:crypto");
const path = require("node:path");
const root = process.env.RUNTIME_DIR;
const { createApp } = require(path.join(root, "app.js"));
const { createDatabaseClient } = require(path.join(root, "common/database.js"));
const { createOutboxCipher } = require(
  path.join(
    root,
    "modules/organizaciones/infraestructura/outbox-encryption.js",
  ),
);
const { createSession } = require(
  path.join(root, "modules/identidad/aplicacion/session-service.js"),
);

const ORIGIN = "https://app.example.test";
const KEY = randomBytes(32).toString("base64");
const PASSWORD = "a long enough password";

/** Run against the real application with the given settings. */
async function withApp({ publicUrl = `${ORIGIN}/`, key }, use) {
  const set = (name, value) => {
    if (value === undefined || value === null) delete process.env[name];
    else process.env[name] = value;
  };
  set("APP_PUBLIC_URL", publicUrl);
  set("INVITATION_OUTBOX_ENCRYPTION_KEY", key);
  // A trusted proxy lets each case below act as its own client address.
  set("TRUSTED_PROXIES", "127.0.0.1");
  const app = await createApp();
  await app.listen(0, "127.0.0.1");
  const api = `http://127.0.0.1:${app.getHttpServer().address().port}/api/v1`;
  let clients = 0;
  const post = (
    route,
    body,
    {
      client = `203.0.113.${(clients += 1)}`,
      cookie,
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
        ...(cookie && { cookie }),
      },
      body: typeof body === "string" ? body : JSON.stringify(body),
    });
  try {
    await use(post);
  } finally {
    await app.close();
  }
}

const newEmail = () => `${randomUUID()}@example.test`;

async function answers(response, status, message) {
  assert.equal(response.status, status);
  if (message) assert.equal((await response.json()).message, message);
}

(async () => {
  const db = createDatabaseClient(process.env.DATABASE_URL);
  try {
    const organization = await db.organization.create({
      data: { name: "acceptance" },
    });
    const account = async () => {
      const row = await db.account.create({
        data: { emailCanonical: newEmail() },
      });
      return {
        ...row,
        cookie: `session=${await createSession(db, row.id)}`,
      };
    };
    const admin = await account();
    await db.user.create({
      data: {
        organizationId: organization.id,
        accountId: admin.id,
        role: "Administrador",
      },
    });
    const existing = await account();
    const newcomer = newEmail();
    const tokens = {};

    // Invitations are queued through the real route; only delivery is missing.
    await withApp({ key: KEY }, async (post) => {
      for (const [email, role] of [
        [newcomer, "Administrador"],
        [existing.emailCanonical, "Operador"],
      ]) {
        const queued = await post(
          `/organizations/${organization.id}/invitations`,
          { email, role },
          { cookie: admin.cookie },
        );
        assert.equal(queued.status, 202);
        const invitation = await db.invitation.findFirstOrThrow({
          where: { emailCanonical: email },
          include: { outbox: true },
        });
        tokens[email] = createOutboxCipher(KEY).decrypt(
          invitation.outbox.encryptedToken,
          invitation.id,
        );
      }
    });
    const membership = (emailCanonical) =>
      db.user.findFirst({
        where: {
          organizationId: organization.id,
          account: { emailCanonical },
        },
      });

    // Accepting needs login, not the key that queued the invitation.
    await withApp({}, async (post) => {
      const join = (extra, options) =>
        post(
          "/invitations/accept-new",
          { token: tokens[newcomer], password: PASSWORD, ...extra },
          options,
        );

      await answers(await join({}, { origin: null }), 403);
      await answers(await join({}, { origin: "https://evil.test" }), 403);
      await answers(await join({}, { type: "text/plain" }), 415);
      await answers(await join({ password: 12345678 }), 400, "Invalid request");
      await answers(
        await join({ password: "1234567" }),
        400,
        "Password must be between 8 and 128 characters",
      );
      for (const token of ["nope", randomBytes(32).toString("base64url")])
        await answers(await join({ token }), 400, "Invitation failed");
      assert.equal(await membership(newcomer), null);

      // The email and role come from the invitation, never from the request.
      const intruder = newEmail();
      const joined = await join({ email: intruder, role: "Consulta" });
      assert.equal(joined.status, 200);
      assert.deepEqual(await joined.json(), { accepted: true });
      assert.equal(joined.headers.get("set-cookie"), null);
      assert.equal((await membership(newcomer)).role, "Administrador");
      assert.equal(
        await db.account.count({ where: { emailCanonical: intruder } }),
        0,
      );
      await answers(await join(), 400, "Invitation failed");
      const login = await post("/login", {
        email: newcomer,
        password: PASSWORD,
      });
      assert.equal(login.status, 200);

      // An existing account is never touched without its own session.
      const token = tokens[existing.emailCanonical];
      await answers(
        await post("/invitations/accept-new", { token, password: PASSWORD }),
        400,
        "Invitation failed",
      );
      const stored = await db.account.findUniqueOrThrow({
        where: { id: existing.id },
      });
      assert.equal(stored.passwordHash, null);
      const accept = (cookie) =>
        post("/invitations/accept", { token }, { cookie });
      await answers(await accept(undefined), 403);
      await answers(await accept(admin.cookie), 400, "Invitation failed");
      assert.equal(await membership(existing.emailCanonical), null);
      const accepted = await accept(existing.cookie);
      assert.equal(accepted.status, 200);
      assert.equal(
        (await membership(existing.emailCanonical)).role,
        "Operador",
      );

      // Five attempts a minute for each client address behind the proxy.
      const guess = (client) =>
        post(
          "/invitations/accept-new",
          { token: "nope", password: PASSWORD },
          { client },
        );
      for (let i = 0; i < 5; i += 1)
        await answers(await guess("198.51.100.1"), 400);
      await answers(await guess("198.51.100.1"), 429);
      await answers(await guess("198.51.100.2"), 400);
      // A forged left-hand entry or a path variant buys no extra attempts.
      for (let i = 0; i < 5; i += 1)
        await answers(await guess(`9.9.9.${i}, 198.51.100.3`), 400);
      await answers(await guess("9.9.9.9, 198.51.100.3"), 429);
      await answers(
        await post(
          "/invitations/ACCEPT-NEW/",
          { token: "nope", password: PASSWORD },
          { client: "198.51.100.3" },
        ),
        429,
      );
    });

    // Without login there is nothing to accept with.
    await withApp({ publicUrl: null, key: KEY }, async (post) => {
      for (const route of ["/invitations/accept-new", "/invitations/accept"])
        await answers(await post(route, {}), 404);
    });
  } finally {
    await db.$disconnect();
  }
})().catch((error) => {
  require("node:console").error(error);
  process.exitCode = 1;
});
