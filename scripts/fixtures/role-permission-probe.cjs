if (process.env.FIREGUARD_TEST_ISOLATED !== "1") {
  throw new Error("An explicitly isolated test database is required");
}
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
const { createDatabaseClient } = require(path.join(root, "common/database.js"));
// Organization code runs as the API's database user, which row-level security
// restricts; the owner above prepares and checks.
const appDb = createDatabaseClient(process.env.APP_DATABASE_URL);
const { AccessGuard, RequirePermission, SESSION_ACCOUNT } = require(
  path.join(root, "modules/identidad/http/access.js"),
);
const { createSession } = require(
  path.join(root, "modules/identidad/aplicacion/session-service.js"),
);

// Written out on purpose: the probe must not derive it from the code under test.
const MATRIX = {
  read: ["Consulta", "Operador", "EncargadoMaterial", "Administrador"],
  "movement:record": ["Operador", "EncargadoMaterial", "Administrador"],
  "inspection:record": ["Operador", "EncargadoMaterial", "Administrador"],
  "inventory:manage": ["EncargadoMaterial", "Administrador"],
  "maintenance:manage": ["EncargadoMaterial", "Administrador"],
  "users:manage": ["Administrador"],
  "organization:manage": ["Administrador"],
};
const ROLES = ["Consulta", "Operador", "EncargadoMaterial", "Administrador"];
const slug = (permission) => permission.replace(":", "-");

function declareRoute(controller, name, routePath, permission) {
  controller.prototype[name] = (request) => ({
    accountId: request[SESSION_ACCOUNT],
  });
  const descriptor = Object.getOwnPropertyDescriptor(
    controller.prototype,
    name,
  );
  Get(routePath)(controller.prototype, name, descriptor);
  RequirePermission(permission)(controller.prototype, name, descriptor);
  Req()(controller.prototype, name, 0);
}

class ScopedController {}
Controller("api/v1/organizations/:organizationId")(ScopedController);
for (const permission of Object.keys(MATRIX)) {
  declareRoute(
    ScopedController,
    slug(permission),
    slug(permission),
    permission,
  );
}
class UnscopedController {}
Controller("unscoped-probe")(UnscopedController);
declareRoute(UnscopedController, "read", "read", "read");

(async () => {
  const db = createDatabaseClient(process.env.DATABASE_URL);
  class ProbeModule {}
  Module({
    controllers: [ScopedController, UnscopedController],
    providers: [
      { provide: "LOGIN_DATABASE", useValue: appDb },
      AccessGuard,
      { provide: APP_GUARD, useExisting: AccessGuard },
    ],
  })(ProbeModule);
  const app = await NestFactory.create(ProbeModule, { logger: false });
  try {
    const organization = await db.organization.create({
      data: { name: "Permission probe" },
    });
    const other = await db.organization.create({
      data: { name: "Other permission probe" },
    });
    async function actor(memberships) {
      const account = await db.account.create({
        data: { emailCanonical: `${randomUUID()}@example.test` },
      });
      for (const [organizationId, role] of memberships) {
        await db.user.create({
          data: { organizationId, accountId: account.id, role },
        });
      }
      const token = await createSession(db, account.id);
      return { accountId: account.id, cookie: `session=${token}` };
    }
    const members = {};
    for (const role of ROLES) {
      members[role] = await actor([[organization.id, role]]);
    }
    const foreignAdmin = await actor([[other.id, "Administrador"]]);
    const stranger = await actor([]);

    await app.listen(0, "127.0.0.1");
    const base = `http://127.0.0.1:${app.getHttpServer().address().port}`;
    const get = async (url, cookie) => {
      const response = await globalThis.fetch(`${base}${url}`, {
        headers: cookie ? { cookie } : {},
      });
      return { status: response.status, body: await response.json() };
    };
    const route = (permission, organizationId = organization.id) =>
      `/api/v1/organizations/${organizationId}/${slug(permission)}`;

    for (const [permission, allowed] of Object.entries(MATRIX)) {
      for (const role of ROLES) {
        const result = await get(route(permission), members[role].cookie);
        const expected = allowed.includes(role) ? 200 : 403;
        assert.equal(result.status, expected, `${role} ${permission}`);
        if (expected === 200)
          assert.equal(result.body.accountId, members[role].accountId);
      }
    }

    // A non-member cannot tell an existing organization from a missing one.
    const missing = await get(route("read", randomUUID()), stranger.cookie);
    assert.equal(missing.status, 404);
    for (const outsider of [stranger, foreignAdmin]) {
      assert.deepEqual(await get(route("read"), outsider.cookie), missing);
    }
    assert.deepEqual(
      await get(route("read", other.id), members.Administrador.cookie),
      missing,
    );
    assert.deepEqual(
      await get(route("read", "not-a-uuid"), members.Administrador.cookie),
      missing,
    );
    assert.equal(
      (await get(route("read", other.id), foreignAdmin.cookie)).status,
      200,
    );

    // Without a session nothing is revealed, whatever the organization.
    for (const id of [organization.id, randomUUID(), "not-a-uuid"]) {
      assert.equal((await get(route("read", id))).status, 403);
    }
    assert.equal(
      (await get("/unscoped-probe/read", members.Administrador.cookie)).status,
      403,
    );

    // Role and membership changes apply to the next request.
    const where = {
      organizationId_accountId: {
        organizationId: organization.id,
        accountId: members.Consulta.accountId,
      },
    };
    await db.user.update({ where, data: { role: "Administrador" } });
    assert.equal(
      (await get(route("users:manage"), members.Consulta.cookie)).status,
      200,
    );
    await db.user.delete({ where });
    assert.deepEqual(
      await get(route("read"), members.Consulta.cookie),
      missing,
    );

    // A failing membership lookup denies the request.
    await db.$executeRawUnsafe('ALTER TABLE "User" RENAME TO "User_hidden"');
    try {
      assert.equal(
        (await get(route("read"), members.Administrador.cookie)).status,
        403,
      );
    } finally {
      await db.$executeRawUnsafe('ALTER TABLE "User_hidden" RENAME TO "User"');
    }
  } finally {
    await app.close();
    await db.$disconnect();
    await appDb.$disconnect();
  }
})().catch((error) => {
  require("node:console").error(error);
  process.exitCode = 1;
});
