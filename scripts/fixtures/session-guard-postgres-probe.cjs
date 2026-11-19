require("../../apps/api/node_modules/reflect-metadata");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const path = require("node:path");
const {
  Controller,
  Get,
  Module,
  Req,
} = require("../../apps/api/node_modules/@nestjs/common");
const {
  APP_GUARD,
  NestFactory,
} = require("../../apps/api/node_modules/@nestjs/core");
const root = process.env.RUNTIME_DIR;
const { createDatabaseClient } = require(path.join(root, "database.js"));
const { AccessGuard, AuthenticatedRoute, SESSION_ACCOUNT } = require(
  path.join(root, "access.js"),
);
const { LoginController } = require(path.join(root, "login-controller.js"));
const { createSession } = require(path.join(root, "session-service.js"));
const { digestSessionToken } = require(path.join(root, "session-token.js"));

class ProtectedController {
  get(request) {
    return { accountId: request[SESSION_ACCOUNT] };
  }
}
Controller("guard-probe")(ProtectedController);
Get()(
  ProtectedController.prototype,
  "get",
  Object.getOwnPropertyDescriptor(ProtectedController.prototype, "get"),
);
AuthenticatedRoute()(
  ProtectedController.prototype,
  "get",
  Object.getOwnPropertyDescriptor(ProtectedController.prototype, "get"),
);
Req()(ProtectedController.prototype, "get", 0);

(async () => {
  const db = createDatabaseClient(process.env.DATABASE_URL);
  class ProbeModule {}
  Module({
    controllers: [ProtectedController, LoginController],
    providers: [
      { provide: "LOGIN_DATABASE", useValue: db },
      AccessGuard,
      { provide: APP_GUARD, useExisting: AccessGuard },
    ],
  })(ProbeModule);
  const app = await NestFactory.create(ProbeModule, { logger: false });
  try {
    const account = await db.account.create({
      data: { emailCanonical: `${randomUUID()}@example.test` },
    });
    const token = await createSession(db, account.id);
    const where = { tokenHash: digestSessionToken(token) };
    const before = new Date(Date.now() - 86400000);
    await db.session.update({
      where,
      data: {
        createdAt: new Date(before.getTime() - 86400000),
        lastActiveAt: before,
      },
    });
    await app.listen(0, "127.0.0.1");
    const base = `http://127.0.0.1:${app.getHttpServer().address().port}`;
    const request = (cookie) =>
      globalThis.fetch(`${base}/guard-probe`, {
        headers: cookie ? { cookie } : {},
      });
    assert.equal((await request()).status, 403);
    const valid = await request(`session=${token}`);
    assert.equal(valid.status, 200);
    assert.deepEqual(await valid.json(), { accountId: account.id });
    assert.ok(
      (await db.session.findUniqueOrThrow({ where })).lastActiveAt > before,
    );
    const login = await globalThis.fetch(`${base}/api/v1/login`, {
      method: "POST",
      headers: { cookie: `session=${token}` },
    });
    assert.equal(login.status, 403);
    assert.equal(login.headers.get("set-cookie"), null);
    await db.session.update({
      where,
      data: { createdAt: new Date(0), lastActiveAt: new Date(0) },
    });
    assert.equal((await request(`session=${token}`)).status, 403);
    await db.session.delete({ where });
    assert.equal((await request(`session=${token}`)).status, 403);
  } finally {
    await app.close();
    await db.$disconnect();
  }
})().catch((error) => {
  require("node:console").error(error);
  process.exitCode = 1;
});
