if (process.env.FIREGUARD_TEST_ISOLATED !== "1") {
  throw new Error("An explicitly isolated test database is required");
}
// Fail unless the last line is reached: an event loop that empties early would
// otherwise exit as a success.
process.exitCode = 1;
// Who the session belongs to, and where. The API under test connects as the
// user row-level security restricts; the owner prepares and inspects.
const console = require("node:console");
const assert = require("node:assert/strict");
const path = require("node:path");
const { answers, newMember, withApp } = require("./inventory-http.cjs");
const root = process.env.RUNTIME_DIR;
const { createDatabaseClient } = require(path.join(root, "common/database.js"));

(async () => {
  const db = createDatabaseClient(process.env.DATABASE_URL);
  try {
    const newOrganization = (name) =>
      db.organization.create({ data: { name: `${name} (session)` } });
    const zeta = await newOrganization("zeta");
    const nandu = await newOrganization("Ñandú");
    const alamo = await newOrganization("Álamo");
    const nunca = await newOrganization("nunca");
    const twin = await newOrganization("nunca");
    const other = await newOrganization("otra");

    const account = await newMember(db, zeta.id, "Consulta");
    const join = (organization, role) =>
      db.user.create({
        data: { organizationId: organization.id, accountId: account.id, role },
      });
    await join(nandu, "Operador");
    await join(alamo, "Administrador");
    await join(nunca, "EncargadoMaterial");
    await join(twin, "Consulta");
    const stranger = await newMember(db, other.id, "Administrador");
    const nobody = await newMember(db, other.id, "Consulta");
    await db.user.deleteMany({ where: { accountId: nobody.id } });

    const expected = async (who, organizations) => {
      const { emailCanonical } = await db.account.findUniqueOrThrow({
        where: { id: who.id },
      });
      return {
        account: { id: who.id, email: emailCanonical },
        organizations: organizations.map(([{ id, name }, role]) => ({
          id,
          name,
          role,
        })),
      };
    };
    // Two with one name are told apart by identifier.
    const twins = [
      [nunca, "EncargadoMaterial"],
      [twin, "Consulta"],
    ].sort(([a], [b]) => (a.id < b.id ? -1 : 1));

    await withApp(async (call) => {
      const session = (who, options) =>
        call("GET", "/session", { cookie: who?.cookie, ...options });

      // A session is enough: no organization, permission or origin.
      const response = await session(account, { origin: null });
      assert.equal(response.headers.get("cache-control"), "no-store");
      assert.deepEqual(
        await answers(response, 200),
        await expected(account, [
          [alamo, "Administrador"],
          ...twins,
          [nandu, "Operador"],
          [zeta, "Consulta"],
        ]),
      );
      // Each account sees its own organizations only.
      assert.deepEqual(
        await answers(await session(stranger), 200),
        await expected(stranger, [[other, "Administrador"]]),
      );
      assert.deepEqual(
        await answers(await session(nobody), 200),
        await expected(nobody, []),
      );
      for (const who of [null, { cookie: "session=nope" }])
        await answers(await session(who), 403);

      // What changes is seen at once.
      await db.user.deleteMany({
        where: {
          accountId: account.id,
          organizationId: { in: [nandu.id, nunca.id, twin.id] },
        },
      });
      await db.user.updateMany({
        where: { accountId: account.id, organizationId: zeta.id },
        data: { role: "Operador" },
      });
      assert.deepEqual(
        await answers(await session(account), 200),
        await expected(account, [
          [alamo, "Administrador"],
          [zeta, "Operador"],
        ]),
      );

      // Signing out ends it.
      await answers(
        await call("POST", "/logout", { cookie: account.cookie }),
        200,
      );
      await answers(await session(account), 403);
    });
    console.log("PASS session route");
    process.exitCode = 0;
  } finally {
    await db.$disconnect();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
