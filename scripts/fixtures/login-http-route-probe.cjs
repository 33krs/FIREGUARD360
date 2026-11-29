require("../../apps/api/node_modules/reflect-metadata");
const assert = require("node:assert/strict");
const path = require("node:path");
const { Module } = require("../../apps/api/node_modules/@nestjs/common");
const { NestFactory } = require("../../apps/api/node_modules/@nestjs/core");
const {
  ThrottlerModule,
} = require("../../apps/api/node_modules/@nestjs/throttler");
const root = process.env.RUNTIME_DIR;
const { LoginController } = require(
  path.join(root, "modules/identidad/http/login-controller.js"),
);
const { hashPassword } = require(
  path.join(root, "modules/identidad/infraestructura/password.js"),
);

(async () => {
  const hash = await hashPassword("correct-password");
  let failures = 0;
  let blockedUntil = null;
  let sessions = 0;
  const tx = {
    $executeRaw: async (strings, ...values) => {
      const sql = strings.join("?");
      if (sql.startsWith('UPDATE "LoginAttempt"')) {
        if (sql.includes('"failures" = 0')) {
          failures = 0;
          blockedUntil = null;
        } else {
          failures = values[0];
          blockedUntil = values[1];
        }
      }
      return 1;
    },
    $queryRaw: async (strings) => {
      const sql = strings.join("?");
      if (sql.includes('FROM "LoginAttempt"'))
        return [{ failures, blockedUntil }];
      if (sql.includes("clock_timestamp")) return [{ now: new Date() }];
      if (sql.includes('FROM "Account"'))
        return [{ id: "account", passwordHash: hash }];
      throw new Error("Unexpected query");
    },
    session: {
      create: async () => {
        sessions++;
      },
    },
  };
  const db = { $transaction: (fn) => fn(tx) };
  process.env.APP_PUBLIC_URL = "https://app.example.test/";
  class TestModule {}
  Module({
    imports: [
      ThrottlerModule.forRoot({
        // This probe covers the lockout; the address limit would hide it.
        skipIf: () => true,
        throttlers: [{ ttl: 60000, limit: 1 }],
      }),
    ],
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
        body: JSON.stringify({ email: "test@example.test", password }),
      });
    const form = await globalThis.fetch(url, {
      method: "POST",
      headers: {
        "content-type": "application/x-www-form-urlencoded",
        origin: "https://app.example.test",
      },
      body: "email=test%40example.test&password=correct-password",
    });
    assert.equal(form.status, 415);
    for (const origin of [undefined, "https://untrusted.example", "null"]) {
      const headers = { "content-type": "application/json" };
      if (origin) headers.origin = origin;
      const rejected = await globalThis.fetch(url, {
        method: "POST",
        headers,
        body: JSON.stringify({
          email: "test@example.test",
          password: "correct-password",
        }),
      });
      assert.equal(rejected.status, 403);
      assert.equal(rejected.headers.get("set-cookie"), null);
      assert.equal(sessions, 0);
      assert.equal(failures, 0);
    }
    const success = await login("correct-password");
    assert.equal(success.status, 200);
    const cookie = success.headers.get("set-cookie");
    assert.match(cookie, /HttpOnly/);
    assert.match(cookie, /Secure/);
    assert.match(cookie, /SameSite=Lax/);
    assert.deepEqual(await success.json(), { authenticated: true });
    for (let i = 0; i < 5; i++) {
      const failed = await login("wrong-password");
      assert.equal(failed.status, 401);
      assert.equal(failed.headers.get("set-cookie"), null);
    }
    const limited = await login("correct-password");
    assert.equal(limited.status, 429);
    assert.equal(limited.headers.get("set-cookie"), null);
    assert.equal(sessions, 1);
  } finally {
    await app.close();
  }
})().catch((error) => {
  require("node:console").error(error);
  process.exitCode = 1;
});
