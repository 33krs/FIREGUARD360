if (
  process.env.FIREGUARD_TEST_ISOLATED !== "1" ||
  !process.env.FIREGUARD_TEST_DATABASE_URL ||
  !process.env.APP_DATABASE_URL
) {
  throw new Error("An explicitly isolated test database is required");
}
const assert = require("node:assert/strict");
const { randomUUID, createHash } = require("node:crypto");
const path = require("node:path");
const root = process.env.RUNTIME_DIR;
const { createApp } = require(path.join(root, "app.js"));
const { hashPassword } = require(
  path.join(root, "modules/identidad/infraestructura/password.js"),
);
const { createDatabaseClient } = require(path.join(root, "common/database.js"));
const { authenticateSession } = require(
  path.join(root, "modules/identidad/aplicacion/session-service.js"),
);
const db = createDatabaseClient(process.env.FIREGUARD_TEST_DATABASE_URL);
const email = `${randomUUID()}@example.test`;
const identityHash = createHash("sha256").update(email).digest("hex");
(async () => {
  const account = await db.account.create({
    data: {
      emailCanonical: email,
      passwordHash: await hashPassword("correct-password"),
    },
  });
  process.env.APP_PUBLIC_URL = "https://app.example.test/";
  const [{ started }] =
    await db.$queryRaw`SELECT clock_timestamp()::text AS started`;
  // The real application: its own wiring, request limit and database user.
  const app = await createApp();
  await app.listen(0, "127.0.0.1");
  try {
    const url = `http://127.0.0.1:${app.getHttpServer().address().port}/api/v1/login`;
    const login = (password) =>
      globalThis.fetch(url, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: "https://app.example.test",
        },
        body: JSON.stringify({ email, password }),
      });
    const results = await Promise.all(
      Array.from({ length: 6 }, () => login("wrong-password")),
    );
    assert.equal(
      results.filter((response) => response.status === 401).length,
      5,
    );
    assert.equal(
      results.filter((response) => response.status === 429).length,
      1,
    );
    for (const response of results)
      assert.equal(response.headers.get("set-cookie"), null);
    // The application signs in as its own user, which row-level security
    // restricts, and never as the owner this probe prepares with.
    const apiUser = new globalThis.URL(process.env.APP_DATABASE_URL).username;
    const [{ connections }] = await db.$queryRaw`
      SELECT count(*)::int AS connections FROM pg_stat_activity
      WHERE datname = current_database() AND usename = ${apiUser}
        AND backend_start > ${started}::timestamptz`;
    assert.ok(connections > 0, "the API did not use its restricted user");
    assert.equal((await login("correct-password")).status, 429);
    assert.equal(
      await db.session.count({ where: { accountId: account.id } }),
      0,
    );
    await db.$executeRaw`UPDATE "LoginAttempt" SET "blockedUntil" = now() - interval '1 second' WHERE "identityHash" = ${identityHash}`;
    const success = await login("correct-password");
    assert.equal(success.status, 200);
    const cookie = success.headers.get("set-cookie");
    assert.match(cookie, /HttpOnly/);
    assert.match(cookie, /Secure/);
    assert.match(cookie, /SameSite=Lax/);
    const token = decodeURIComponent(cookie.match(/^session=([^;]+)/)[1]);
    assert.equal(await authenticateSession(db, token), account.id);
    assert.deepEqual(await success.json(), { authenticated: true });
    assert.equal(
      await db.session.count({ where: { accountId: account.id } }),
      1,
    );
    const row = await db.loginAttempt.findUniqueOrThrow({
      where: { identityHash },
    });
    assert.equal(row.failures, 0);
    assert.equal(row.blockedUntil, null);
  } finally {
    await app.close();
  }
})()
  .catch((error) => {
    require("node:console").error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    try {
      try {
        await db.loginAttempt.deleteMany({ where: { identityHash } });
      } finally {
        await db.account.deleteMany({ where: { emailCanonical: email } });
      }
    } finally {
      await db.$disconnect();
    }
  })
  .catch((error) => {
    require("node:console").error(error);
    process.exitCode = 1;
  });
