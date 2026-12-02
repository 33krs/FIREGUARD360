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
const { issueQrToken } = require(
  path.join(root, "modules/inventario/dominio/qr-token.js"),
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
      const found = await asset.findFirst({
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
      const member = await db.user.create({
        data: { organizationId: id, accountId: account.id, role },
      });
      const nameKey = name.toLowerCase();
      const category = await db.category.create({
        data: { organizationId: id, group: "EppEra", name, nameKey },
      });
      const place = await db.place.create({
        data: { organizationId: id, name, nameKey },
      });
      // What every new asset of this organization needs besides its code.
      const columns = {
        name,
        categoryId: category.id,
        placeId: place.id,
        state: "OPERATIVO",
      };
      const asset = await db.asset.create({
        data: {
          ...columns,
          organizationId: id,
          code: `${name}-1`,
          codeKey: `${nameKey}-1`,
          qrToken: issueQrToken(),
        },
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
      return { id, member, category, place, columns, asset, invitation };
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
    // Memberships offer every operation, assets only what the application does.
    const foreign = { id: other.member.id };
    const compound = (organizationId) => ({
      organizationId_accountId: { organizationId, accountId: account.id },
    });
    const ids = (rows) => rows.map((row) => row.id);

    // Reads never leave the organization.
    assert.deepEqual(ids(await user.findMany()), [mine.member.id]);
    assert.equal(await user.count(), 1);
    assert.deepEqual(await user.count({ select: { _all: true } }), {
      _all: 1,
    });
    assert.equal(await user.findUnique({ where: foreign }), null);
    assert.equal(await user.findFirst({ where: foreign }), null);
    assert.equal(
      await user.findFirst({ where: { organizationId: other.id } }),
      null,
    );
    assert.equal(await user.findUnique({ where: compound(other.id) }), null);
    await assert.rejects(user.findUniqueOrThrow({ where: foreign }), MISSING);
    await assert.rejects(user.findFirstOrThrow({ where: foreign }), MISSING);
    assert.deepEqual(
      ids(
        await user.findMany({
          where: {
            OR: [{ organizationId: other.id }, { id: mine.member.id }],
          },
        }),
      ),
      [mine.member.id],
    );
    // A cursor is looked up on its own: it must not resolve a foreign row.
    for (const cursor of [
      foreign,
      compound(other.id),
      { id: other.member.id, role: "Administrador" },
    ]) {
      const query = { cursor, orderBy: [{ role: "desc" }, { id: "asc" }] };
      assert.equal(await user.count(query), 0);
      assert.deepEqual(await user.findMany(query), []);
      assert.equal(await user.findFirst(query), null);
      assert.equal(
        (await user.aggregate({ ...query, _count: true }))._count,
        0,
      );
    }
    for (const cursor of [{ id: mine.member.id }, compound(mine.id)]) {
      assert.equal(await user.count({ cursor }), 1);
      assert.deepEqual(
        await user.findMany({
          cursor,
          distinct: ["role"],
          orderBy: { role: "asc" },
          select: { id: true },
        }),
        [{ id: mine.member.id }],
      );
    }
    assert.equal((await user.aggregate({ _count: true }))._count, 1);
    assert.deepEqual(
      (await user.groupBy({ by: ["organizationId"], _count: true })).map(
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
    const demote = { role: "Consulta" };
    assert.equal(
      (await user.updateMany({ where: foreign, data: demote })).count,
      0,
    );
    assert.deepEqual(
      await user.updateManyAndReturn({ where: foreign, data: demote }),
      [],
    );
    await assert.rejects(
      user.update({ where: foreign, data: demote }),
      MISSING,
    );
    await assert.rejects(user.delete({ where: foreign }), MISSING);
    assert.equal((await user.deleteMany({ where: foreign })).count, 0);
    const upserted = await user.upsert({
      where: foreign,
      create: demote,
      update: demote,
    });
    assert.equal(upserted.organizationId, mine.id);
    assert.notEqual(upserted.id, other.member.id);

    // Own rows work, and creations belong to the organization.
    const updated = await user.update({
      where: { id: mine.member.id },
      data: { role: "EncargadoMaterial" },
    });
    assert.equal(updated.role, "EncargadoMaterial");
    const created = await user.create({ data: demote });
    assert.equal(created.organizationId, mine.id);
    await user.createMany({ data: [demote] });
    const [returned] = await user.createManyAndReturn({ data: demote });
    assert.equal(returned.organizationId, mine.id);
    await assert.rejects(
      user.create({ data: { organizationId: other.id, role: "Consulta" } }),
      OUTSIDE,
    );
    await assert.rejects(
      user.update({
        where: { id: mine.member.id },
        data: { organizationId: other.id },
      }),
      OUTSIDE,
    );

    // Assets are listed, found, added and changed, within the organization.
    await inOrganization(appDb, mine.id, async (tx) => {
      assert.deepEqual(Object.keys(tx.asset).sort(), [
        "create",
        "findFirst",
        "findMany",
        "update",
      ]);
    });
    const codes = (rows) => rows.map((row) => row.code);
    const theirs = { id: other.asset.id };
    assert.deepEqual(codes(await asset.findMany()), ["Mine-1"]);
    assert.equal(await asset.findFirst({ where: theirs }), null);
    assert.equal(
      await asset.findFirst({ where: { organizationId: other.id } }),
      null,
    );
    assert.deepEqual(
      codes(
        await asset.findMany({
          where: { OR: [{ organizationId: other.id }, { code: "Mine-1" }] },
        }),
      ),
      ["Mine-1"],
    );
    assert.deepEqual(await asset.findMany({ cursor: theirs }), []);
    await assert.rejects(
      asset.update({ where: theirs, data: { name: "changed" } }),
      MISSING,
    );
    const changed = await asset.update({
      where: { id: mine.asset.id },
      data: { name: "changed" },
    });
    assert.equal(changed.name, "changed");
    const added = {
      ...mine.columns,
      code: "Mine-2",
      codeKey: "mine-2",
      qrToken: issueQrToken(),
    };
    assert.equal((await asset.create({ data: added })).organizationId, mine.id);
    await assert.rejects(
      asset.create({ data: { ...added, organizationId: other.id } }),
      OUTSIDE,
    );
    await assert.rejects(
      asset.update({
        where: { id: mine.asset.id },
        data: { organizationId: other.id },
      }),
      OUTSIDE,
    );
    // Its category and place must be of the same organization.
    for (const foreignColumn of [
      { categoryId: other.category.id },
      { placeId: other.place.id },
    ]) {
      await assert.rejects(
        asset.create({
          data: {
            ...added,
            code: "Mine-3",
            codeKey: "mine-3",
            qrToken: issueQrToken(),
            ...foreignColumn,
          },
        }),
        { code: "P2003" },
      );
      await assert.rejects(
        asset.update({ where: { id: mine.asset.id }, data: foreignColumn }),
        { code: "P2003" },
      );
    }

    // A person is of the organization, and so is the member they are.
    const person = calls(appDb, mine.id, "person");
    const registered = { name: "p", nameKey: "p", rut: "5-0" };
    assert.equal(
      (await person.create({ data: registered })).organizationId,
      mine.id,
    );
    await assert.rejects(
      person.create({
        data: { ...registered, rut: "6-0", organizationId: other.id },
      }),
      OUTSIDE,
    );
    await assert.rejects(
      person.create({
        data: { ...registered, rut: "7-0", userId: other.member.id },
      }),
      { code: "P2003" },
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
      (tx) => tx.asset.findFirst().category(),
      (tx) => tx.asset.findFirst().place(),
      (tx) => tx.person.findFirst().user(),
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
    assert.equal((await user.deleteMany()).count, 5);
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
