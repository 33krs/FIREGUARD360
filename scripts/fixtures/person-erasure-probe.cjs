if (process.env.FIREGUARD_TEST_ISOLATED !== "1") {
  throw new Error("An explicitly isolated test database is required");
}
// Fail unless the last line is reached: an event loop that empties early would
// otherwise exit as a success.
process.exitCode = 1;
// Erasing a person's personal data, over HTTP and in the database.
const console = require("node:console");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const path = require("node:path");
const {
  answers,
  auditOf,
  newMember,
  overlap,
  withApp,
} = require("./inventory-http.cjs");
const root = process.env.RUNTIME_DIR;
const { createDatabaseClient } = require(path.join(root, "common/database.js"));
const HOLDS = "That person still holds assets";
const LINKED = "That person is linked to a member";
const ERASED = "That person was erased";
const GONE = "Persona eliminada";
const ANA = "12345678-5";

(async () => {
  const db = createDatabaseClient(process.env.DATABASE_URL);
  try {
    const newOrganization = async (name) =>
      (await db.organization.create({ data: { name } })).id;
    const ours = await newOrganization("erasure");
    const theirs = await newOrganization("erasure-other");
    const admin = await newMember(db, ours, "Administrador");
    const others = [
      await newMember(db, ours, "EncargadoMaterial"),
      await newMember(db, ours, "Operador"),
      await newMember(db, ours, "Consulta"),
    ];
    const outsider = await newMember(db, theirs, "Administrador");

    await withApp(async (call) => {
      const send = (
        method,
        route,
        body,
        { who = admin, organizationId = ours, ...options } = {},
      ) =>
        call(method, `/organizations/${organizationId}/${route}`, {
          cookie: who?.cookie,
          body,
          ...options,
        });
      const made = async (route, body, key, options) =>
        (await answers(await send("POST", route, body, options), 201))[key];
      const erase = (id, options) =>
        send("POST", `people/${id}/erasure`, {}, options);
      const list = async () =>
        (await answers(await send("GET", "people"), 200)).people;

      const ana = await made(
        "people",
        { name: "Ana Rojas", rut: ANA },
        "person",
      );
      const beto = await made(
        "people",
        {
          name: "Beto Soto",
          rut: "9876543-3",
          userId: (
            await db.user.findFirstOrThrow({
              where: { accountId: others[2].id },
            })
          ).id,
        },
        "person",
      );
      const foreign = await made(
        "people",
        { name: "Dora Ajena", rut: ANA },
        "person",
        { who: outsider, organizationId: theirs },
      );
      const category = await made(
        "categories",
        { name: "Mangueras", group: "MaterialMenor" },
        "category",
      );
      const place = await made("places", { name: "Bodega" }, "place");
      const asset = await made(
        "assets",
        {
          code: "M-1",
          name: "Manguera",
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
      await answers(await move({ kind: "assignment", personId: ana.id }), 201);

      const rows = async () => ({
        people: await db.person.findMany({ orderBy: { id: "asc" } }),
        events: await db.auditEvent.findMany({ orderBy: { id: "asc" } }),
      });
      const nothingChanged = async (use) => {
        const before = await rows();
        await use();
        assert.deepEqual(await rows(), before);
      };

      // Only an administrator of the organization, from the application.
      await nothingChanged(async () => {
        for (const who of [...others, null])
          await answers(await erase(ana.id, { who }), 403);
        await answers(await erase(ana.id, { who: outsider }), 404);
        for (const origin of [null, "https://evil.example.test"])
          await answers(await erase(ana.id, { origin }), 403);
        for (const id of [foreign.id, randomUUID(), "nope"])
          await answers(await erase(id), 404);
        // Not while they hold something, nor while they are a member.
        await answers(await erase(ana.id), 409, HOLDS);
        await answers(await erase(beto.id), 409, LINKED);
      });

      await answers(await move({ kind: "return" }), 201);
      const gone = {
        id: ana.id,
        name: GONE,
        rut: null,
        active: false,
        userId: null,
      };
      assert.deepEqual((await answers(await erase(ana.id), 200)).person, gone);
      const stored = await db.person.findUniqueOrThrow({
        where: { id: ana.id },
      });
      assert.ok(stored.erasedAt instanceof Date);
      assert.equal(stored.nameKey, "persona eliminada");
      assert.deepEqual((await auditOf(db, ana.id)).at(-1), {
        organizationId: ours,
        actorAccountId: admin.id,
        action: "person.erased",
        entityType: "Person",
        before: { active: true, userId: null },
        after: { active: false, userId: null, changed: ["name", "rut"] },
      });
      const written = JSON.stringify(
        await db.auditEvent.findMany({ where: { entityType: "Person" } }),
      );
      for (const personal of ["Ana Rojas", "12345678"])
        assert.equal(written.includes(personal), false, personal);

      // Again changes nothing, and neither does anything else.
      await nothingChanged(async () => {
        assert.deepEqual(
          (await answers(await erase(ana.id), 200)).person,
          gone,
        );
        for (const body of [
          { name: "Ana Rojas" },
          { rut: ANA },
          { active: true },
        ])
          await answers(
            await send("PATCH", `people/${ana.id}`, body),
            409,
            ERASED,
          );
      });
      const given = await move({ kind: "assignment", personId: ana.id });
      assert.equal(given.status, 409);
      await answers(await send("GET", `people/${ana.id}/holdings/sheet`), 404);

      // The movements stay, and name nobody.
      const history = await answers(
        await send("GET", `assets/${asset.id}/movements`),
        200,
      );
      // They point at the person, whom the registry now names to nobody.
      const said = JSON.stringify(history);
      assert.ok(said.includes(ana.id), said);
      assert.equal(said.includes("Ana Rojas"), false);
      assert.deepEqual(
        (await list()).find(({ id }) => id === ana.id),
        gone,
      );
      // Their RUT is free for whoever has it.
      await made("people", { name: "Ana otra vez", rut: ANA }, "person");
      assert.equal((await list()).filter(({ rut }) => rut === null).length, 1);

      // The database holds it, whoever asks.
      const set = (id, changes) =>
        db.person.update({ where: { id }, data: changes });
      await assert.rejects(
        set(ana.id, { name: "Ana Rojas" }),
        /An erased person cannot be changed/,
      );
      await assert.rejects(set(beto.id, { rut: null }), /Person_erasure_check/);
      await assert.rejects(
        set(beto.id, { erasedAt: new Date() }),
        /Person_erasure_check/,
      );

      // Erased while being given something: one of the two is refused.
      await answers(
        await send("PATCH", `people/${beto.id}`, { userId: null }),
        200,
      );
      const [erased, assigned] = await overlap(
        db,
        () => erase(beto.id),
        () => move({ kind: "assignment", personId: beto.id }),
      );
      const after = (await list()).find(({ id }) => id === beto.id);
      if (erased === 200) assert.deepEqual([assigned, after.rut], [409, null]);
      else assert.deepEqual([erased, assigned], [409, 201]);
    });

    console.log("PASS person erasure");
    process.exitCode = 0;
  } finally {
    await db.$disconnect();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
