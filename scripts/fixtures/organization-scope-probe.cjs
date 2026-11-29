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
  NotFoundException,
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
const { inOrganization } = require(
  path.join(root, "common/organization-scope.js"),
);
const { AccessGuard, REQUEST_ORGANIZATION, RequirePermission } = require(
  path.join(root, "modules/identidad/http/access.js"),
);
const { createSession } = require(
  path.join(root, "modules/identidad/aplicacion/session-service.js"),
);

const OUTSIDE = /organization scope/;
const MISSING = { code: "P2025" };
/** Each call in its own organization transaction. */
const calls = (client, organizationId, model) =>
  new Proxy(
    {},
    {
      get: (_, operation) => (args) =>
        inOrganization(client, organizationId, (tx) =>
          tx[model][operation](args),
        ),
    },
  );

/** A tenant of one organization asks for assets by identifier over HTTP. */
async function checkRoutes(db, mine, other, dualAccountId) {
  class AssetController {
    async get(request) {
      const asset = calls(appDb, request[REQUEST_ORGANIZATION], "asset");
      const found = await asset.findUnique({
        where: { id: request.params.assetId },
      });
      if (!found) throw new NotFoundException();
      return { code: found.code };
    }
  }
  Controller("api/v1/organizations/:organizationId/assets")(AssetController);
  const descriptor = Object.getOwnPropertyDescriptor(
    AssetController.prototype,
    "get",
  );
  Get(":assetId")(AssetController.prototype, "get", descriptor);
  RequirePermission("read")(AssetController.prototype, "get", descriptor);
  Req()(AssetController.prototype, "get", 0);
  class ProbeModule {}
  Module({
    controllers: [AssetController],
    providers: [
      { provide: "LOGIN_DATABASE", useValue: appDb },
      AccessGuard,
      { provide: APP_GUARD, useExisting: AccessGuard },
    ],
  })(ProbeModule);

  const tenant = await db.account.create({
    data: { emailCanonical: `${randomUUID()}@example.test` },
  });
  await db.user.create({
    data: { organizationId: mine.id, accountId: tenant.id, role: "Consulta" },
  });
  const app = await NestFactory.create(ProbeModule, { logger: false });
  try {
    await app.listen(0, "127.0.0.1");
    const base = `http://127.0.0.1:${app.getHttpServer().address().port}`;
    const sessionOf = async (accountId) =>
      `session=${await createSession(db, accountId)}`;
    const single = await sessionOf(tenant.id);
    const dual = await sessionOf(dualAccountId);
    const status = async (cookie, organizationId, assetId) => {
      const url = `${base}/api/v1/organizations/${organizationId}/assets/${assetId}`;
      return (await globalThis.fetch(url, { headers: { cookie } })).status;
    };
    assert.equal(await status(single, mine.id, mine.asset.id), 200);
    assert.equal(
      await status(single, mine.id.toUpperCase(), mine.asset.id),
      200,
    );
    // I-01: another organization's identifiers are not found, either way.
    assert.equal(await status(single, mine.id, other.asset.id), 404);
    assert.equal(await status(single, other.id, other.asset.id), 404);
    // A member of both only reaches the organization named in the URL.
    assert.equal(await status(dual, mine.id, other.asset.id), 404);
    assert.equal(await status(dual, other.id, other.asset.id), 200);
  } finally {
    await app.close();
    await db.user.deleteMany({ where: { accountId: tenant.id } });
  }
}

(async () => {
  const db = createDatabaseClient(process.env.DATABASE_URL);
  try {
    const account = await db.account.create({
      data: { emailCanonical: `${randomUUID()}@example.test` },
    });
    async function seed(name, role) {
      const { id } = await db.organization.create({ data: { name } });
      // The same person belongs to both organizations.
      await db.user.create({
        data: { organizationId: id, accountId: account.id, role },
      });
      const asset = await db.asset.create({
        data: { organizationId: id, code: `${name}-1`, name },
      });
      const invitation = await db.invitation.create({
        data: {
          organizationId: id,
          emailCanonical: `${randomUUID()}@example.test`,
          role: "Consulta",
          tokenHash: randomUUID(),
          expiresAt: new Date(Date.now() + 60_000),
        },
      });
      return { id, asset, invitation };
    }
    const mine = await seed("Mine", "Operador");
    const other = await seed("Other", "Administrador");
    const snapshot = async () => {
      const query = {
        where: { organizationId: other.id },
        orderBy: { id: "asc" },
      };
      return {
        assets: await db.asset.findMany(query),
        users: await db.user.findMany(query),
        invitations: await db.invitation.findMany(query),
      };
    };
    await checkRoutes(db, mine, other, account.id);
    const before = await snapshot();
    const asset = calls(appDb, mine.id, "asset");
    const invitation = calls(appDb, mine.id, "invitation");
    const user = calls(appDb, mine.id, "user");
    const foreign = { id: other.asset.id };

    // Reads never leave the organization.
    assert.deepEqual(
      (await asset.findMany()).map((row) => row.code),
      ["Mine-1"],
    );
    assert.equal(await asset.count(), 1);
    assert.deepEqual(await asset.count({ select: { _all: true } }), {
      _all: 1,
    });
    assert.equal(await asset.findUnique({ where: foreign }), null);
    assert.equal(await asset.findFirst({ where: foreign }), null);
    assert.equal(
      await asset.findFirst({ where: { organizationId: other.id } }),
      null,
    );
    assert.equal(
      await asset.findUnique({
        where: {
          organizationId_code: { organizationId: other.id, code: "Other-1" },
        },
      }),
      null,
    );
    await assert.rejects(asset.findUniqueOrThrow({ where: foreign }), MISSING);
    await assert.rejects(asset.findFirstOrThrow({ where: foreign }), MISSING);
    assert.deepEqual(
      (
        await asset.findMany({
          where: { OR: [{ organizationId: other.id }, { code: "Mine-1" }] },
        })
      ).map((row) => row.code),
      ["Mine-1"],
    );
    // A cursor is looked up on its own: it must not resolve a foreign row.
    for (const cursor of [
      foreign,
      { organizationId_code: { organizationId: other.id, code: "Other-1" } },
      { id: other.asset.id, name: "Other" },
    ]) {
      const query = { cursor, orderBy: [{ name: "desc" }, { id: "asc" }] };
      assert.equal(await asset.count(query), 0);
      assert.deepEqual(await asset.findMany(query), []);
      assert.equal(await asset.findFirst(query), null);
      assert.equal(
        (await asset.aggregate({ ...query, _count: true }))._count,
        0,
      );
    }
    for (const cursor of [
      { id: mine.asset.id },
      { organizationId_code: { organizationId: mine.id, code: "Mine-1" } },
    ]) {
      assert.equal(await asset.count({ cursor }), 1);
      assert.deepEqual(
        await asset.findMany({
          cursor,
          distinct: ["name"],
          orderBy: { name: "asc" },
          select: { code: true },
        }),
        [{ code: "Mine-1" }],
      );
    }
    assert.equal((await asset.aggregate({ _count: true }))._count, 1);
    assert.deepEqual(
      (await asset.groupBy({ by: ["organizationId"], _count: true })).map(
        (row) => row.organizationId,
      ),
      [mine.id],
    );
    assert.deepEqual(
      (await user.findMany({ select: { role: true } })).map((row) => row.role),
      ["Operador"],
    );
    assert.equal(
      await invitation.findUnique({
        where: { tokenHash: other.invitation.tokenHash },
      }),
      null,
    );

    // Rows of another organization cannot be changed or removed.
    const rename = { name: "changed" };
    assert.equal(
      (await asset.updateMany({ where: foreign, data: rename })).count,
      0,
    );
    assert.deepEqual(
      await asset.updateManyAndReturn({ where: foreign, data: rename }),
      [],
    );
    await assert.rejects(
      asset.update({ where: foreign, data: rename }),
      MISSING,
    );
    await assert.rejects(asset.delete({ where: foreign }), MISSING);
    assert.equal((await asset.deleteMany({ where: foreign })).count, 0);
    const upserted = await asset.upsert({
      where: foreign,
      create: { code: "Mine-2", name: "created" },
      update: rename,
    });
    assert.equal(upserted.organizationId, mine.id);
    assert.notEqual(upserted.id, other.asset.id);

    // Own rows work, and creations belong to the organization.
    const updated = await asset.update({
      where: { id: mine.asset.id },
      data: rename,
    });
    assert.equal(updated.name, "changed");
    const created = await asset.create({
      data: { code: "Mine-3", name: "created" },
    });
    assert.equal(created.organizationId, mine.id);
    await asset.createMany({ data: [{ code: "Mine-4", name: "created" }] });
    const [returned] = await asset.createManyAndReturn({
      data: { code: "Mine-5", name: "created" },
    });
    assert.equal(returned.organizationId, mine.id);
    await assert.rejects(
      asset.create({
        data: { organizationId: other.id, code: "Other-2", name: "x" },
      }),
      OUTSIDE,
    );
    await assert.rejects(
      asset.update({
        where: { id: mine.asset.id },
        data: { organizationId: other.id },
      }),
      OUTSIDE,
    );

    // Relations and the unrestricted client are out of reach.
    await assert.rejects(
      user.findMany({ include: { account: true } }),
      OUTSIDE,
    );
    for (const follow of [
      (tx) => tx.user.findFirst().account(),
      (tx) => tx.user.findFirst().account().users(),
      (tx) => tx.asset.findFirst().organization(),
      (tx) => tx.invitation.findFirst().outbox(),
      (tx) => tx.account.findUnique({ where: { id: account.id } }).users(),
    ]) {
      await assert.rejects(inOrganization(appDb, mine.id, follow), OUTSIDE);
    }
    await assert.rejects(
      user.findMany({
        where: { account: { users: { some: { organizationId: other.id } } } },
      }),
      OUTSIDE,
    );
    await inOrganization(appDb, mine.id, async (tx) => {
      assert.equal(tx.user.$parent, undefined);
      assert.equal(tx.$transaction, undefined);
      assert.equal(tx.$executeRawUnsafe, undefined);
    });
    assert.equal((await asset.deleteMany()).count, 5);
    assert.deepEqual(await snapshot(), before);
    await assert.rejects(
      inOrganization(appDb, undefined, async () => {}),
      OUTSIDE,
    );
  } finally {
    await db.$disconnect();
    await appDb.$disconnect();
  }
})().catch((error) => {
  require("node:console").error(error);
  process.exitCode = 1;
});
