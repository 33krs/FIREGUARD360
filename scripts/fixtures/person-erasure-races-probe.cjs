if (process.env.FIREGUARD_TEST_ISOLATED !== "1") {
  throw new Error("An explicitly isolated test database is required");
}
// Fail unless the last line is reached: an event loop that empties early would
// otherwise exit as a success.
process.exitCode = 1;
// Erasures that overlap other changes, the restricted role on an erased row, and
// no table keeping the name or the RUT afterwards.
const console = require("node:console");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const path = require("node:path");
const {
  answers,
  newMember,
  overlap,
  whileLocked,
  withApp,
} = require("./inventory-http.cjs");
const root = process.env.RUNTIME_DIR;
const { createDatabaseClient } = require(path.join(root, "common/database.js"));
const { inOrganization } = require(
  path.join(root, "common/organization-scope.js"),
);
// No other probe uses it: they share the database.
const RUT = "23871496-6";
const UUID = /[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}|[0-9a-f]{32,}/g;

(async () => {
  const db = createDatabaseClient(process.env.DATABASE_URL);
  const appDb = createDatabaseClient(process.env.APP_DATABASE_URL);
  try {
    const { id: ours } = await db.organization.create({
      data: { name: "erasure races" },
    });
    const admin = await newMember(db, ours, "Administrador");
    const second = await newMember(db, ours, "Administrador");

    await withApp(async (call) => {
      const send = (method, route, body, who = admin) =>
        call(method, `/organizations/${ours}/${route}`, {
          cookie: who.cookie,
          body,
        });
      const made = async (route, body, key) =>
        (await answers(await send("POST", route, body), 201))[key];
      const person = (name, rut) => made("people", { name, rut }, "person");
      const erase = (id, who) =>
        send("POST", `people/${id}/erasure`, undefined, who);
      const stored = (id) => db.person.findUniqueOrThrow({ where: { id } });
      const erasures = (id) =>
        db.auditEvent.count({
          where: { entityId: id, action: "person.erased" },
        });

      const category = await made(
        "categories",
        { name: "Herramientas", group: "MaterialMenor" },
        "category",
      );
      const place = await made("places", { name: "Bodega" }, "place");
      const asset = await made(
        "assets",
        {
          code: "R-1",
          name: "Hacha",
          categoryId: category.id,
          placeId: place.id,
          state: "OPERATIVO",
        },
        "asset",
      );
      const move = (body) =>
        send("POST", `assets/${asset.id}/movements`, {
          operationId: randomUUID(),
          ...body,
        });

      // An administrator demoted while waiting for the lock erases nothing.
      const zoe = await person("Zacarias Quintanilla", RUT);
      const { id: member } = await db.user.findFirstOrThrow({
        where: { accountId: second.id },
      });
      await answers(
        await whileLocked(
          db,
          ours,
          (tx) =>
            tx.user.update({
              where: { id: member },
              data: { role: "Operador" },
            }),
          () => erase(zoe.id, second),
        ),
        403,
      );
      assert.equal((await stored(zoe.id)).rut, RUT);

      // Whoever comes first wins; the other sees what it left.
      assert.deepEqual(
        await overlap(
          db,
          () => move({ kind: "assignment", personId: zoe.id }),
          () => erase(zoe.id),
        ),
        [201, 409],
      );
      await answers(await move({ kind: "return" }), 201);
      assert.deepEqual(
        await overlap(
          db,
          () => erase(zoe.id),
          () => erase(zoe.id),
          () => send("PATCH", `people/${zoe.id}`, { name: "Vuelve" }),
        ),
        [200, 200, 409],
      );
      assert.equal(await erasures(zoe.id), 1);

      // The restricted role cannot bring the row back.
      for (const data of [
        { name: "Zacarias Quintanilla" },
        { erasedAt: null, rut: "1-9" },
        { active: true },
      ])
        await assert.rejects(
          inOrganization(appDb, ours, (tx) =>
            tx.person.update({ where: { id: zoe.id }, data }),
          ),
          /cannot be changed/,
        );

      // No table keeps the name or the RUT.
      const tables = await db.$queryRaw`
        SELECT table_name::text AS name FROM information_schema.tables
        WHERE table_schema = 'public' AND table_type = 'BASE TABLE'`;
      assert.ok(tables.length > 10);
      for (const { name } of tables) {
        const rows = await db.$queryRawUnsafe(
          `SELECT row_to_json(t)::text AS row FROM "${name}" t`,
        );
        const text = rows.map(({ row }) => row.replace(UUID, "")).join("\n");
        assert.doesNotMatch(text, /zacarias|quintanilla|23871496/i, name);
      }
    });

    console.log("PASS person erasure races");
    process.exitCode = 0;
  } finally {
    await appDb.$disconnect();
    await db.$disconnect();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
