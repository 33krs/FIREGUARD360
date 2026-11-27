if (
  process.env.FIREGUARD_TEST_ISOLATED !== "1" ||
  !process.env.FIREGUARD_TEST_DATABASE_URL
) {
  throw new Error("An explicitly isolated test database is required");
}
require("../../apps/api/node_modules/reflect-metadata");
const assert = require("node:assert/strict");
const { randomUUID, createHash } = require("node:crypto");
const path = require("node:path");
const { Module } = require("../../apps/api/node_modules/@nestjs/common");
const { NestFactory } = require("../../apps/api/node_modules/@nestjs/core");
const {
  ThrottlerModule,
} = require("../../apps/api/node_modules/@nestjs/throttler");
const root = process.env.RUNTIME_DIR;
const { LoginController } = require(path.join(root, "login-controller.js"));
const { hashPassword } = require(path.join(root, "password.js"));
const { createDatabaseClient } = require(path.join(root, "database.js"));
const { authenticateSession } = require(path.join(root, "session-service.js"));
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
  class TestModule {}
  Module({
    imports: [ThrottlerModule.forRoot([{ ttl: 60000, limit: 10 }])],
    controllers: [LoginController],
    providers: [{ provide: "LOGIN_DATABASE", useValue: db }],
  })(TestModule);
  const app = await NestFactory.create(TestModule, { logger: false });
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
