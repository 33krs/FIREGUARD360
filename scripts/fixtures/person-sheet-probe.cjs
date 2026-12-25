if (process.env.FIREGUARD_TEST_ISOLATED !== "1") {
  throw new Error("An explicitly isolated test database is required");
}
// Fail unless the last line is reached.
process.exitCode = 1;
// The sheet of what a person holds over HTTP, against the database (S3, S6.7,
// I-12 for PDF): who may ask for it, and that it says what is stored now.
const console = require("node:console");
const assert = require("node:assert/strict");
const { Buffer } = require("node:buffer");
const { randomUUID } = require("node:crypto");
const path = require("node:path");
const { setTimeout: sleep } = require("node:timers/promises");
const { newMember, answers, withApp } = require("./inventory-http.cjs");
const { readSheet } = require("./pdf-labels.cjs");
const root = process.env.RUNTIME_DIR;
const load = (file) => require(path.join(root, file));
const { createDatabaseClient } = load("common/database.js");
const { assetSearchKey } = load("modules/inventario/dominio/asset-list.js");

const spaceless = (text) => text.replace(/\s/g, "");

(async () => {
  const db = createDatabaseClient(process.env.DATABASE_URL);
  try {
    const organization = async (name) =>
      (await db.organization.create({ data: { name } })).id;
    const ours = await organization("Cuartel de la hoja");
    const theirs = await organization("Cuartel ajeno");
    const added = async (table, organizationId, data) =>
      (await db[table].create({ data: { organizationId, ...data } })).id;
    const named = (name) => ({ name, nameKey: randomUUID() });
    const place = await added("place", ours, named("Bodega"));
    const category = await added("category", ours, {
      ...named("Mangueras"),
      group: "MaterialMenor",
    });
    const asset = async (code) => {
      const record = {
        code,
        codeKey: code.toLowerCase(),
        name: `Manguera ${code}`,
        serialNumber: null,
        categoryId: category,
        placeId: place,
        state: "OPERATIVO",
        qrToken: randomUUID(),
      };
      return added("asset", ours, {
        ...record,
        searchKey: assetSearchKey(record),
      });
    };
    const person = (organizationId, name, rut) =>
      added("person", organizationId, { ...named(name), rut });
    const ana = await person(ours, "Ana Pérez", "12345678-5");
    const beto = await person(ours, "Beto Soto", "9876543-3");
    const nobody = await person(ours, "Carla Díaz", "11111111-1");
    const stranger = await person(theirs, "Dora Ajena", "22222222-2");

    const keeper = await newMember(db, ours, "EncargadoMaterial");
    const administrator = await newMember(db, ours, "Administrador");
    const others = [
      await newMember(db, ours, "Consulta"),
      await newMember(db, ours, "Operador"),
    ];
    const outsider = await newMember(db, theirs, "Administrador");

    const [kept, returned, other] = [
      await asset("H-KEPT"),
      await asset("H-BACK"),
      await asset("H-BETO"),
    ];

    await withApp(async (call) => {
      const move = async (assetId, body) =>
        answers(
          await call(
            "POST",
            `/organizations/${ours}/assets/${assetId}/movements`,
            {
              cookie: keeper.cookie,
              body: { operationId: randomUUID(), ...body },
            },
          ),
          201,
        );
      await move(kept, {
        kind: "assignment",
        personId: ana,
        dueOn: "2099-01-31",
      });
      await move(returned, { kind: "assignment", personId: ana });
      await move(returned, { kind: "return" });
      await move(other, { kind: "assignment", personId: beto });

      const ask = (personId, who = keeper, organizationId = ours) =>
        call(
          "GET",
          `/organizations/${organizationId}/people/${personId}/holdings/sheet`,
          { cookie: who?.cookie },
        );
      const said = async (response) => {
        assert.equal(response.status, 200);
        const pages = readSheet(Buffer.from(await response.arrayBuffer()));
        return spaceless(
          pages.flatMap(({ texts }) => texts.map(({ text }) => text)).join(""),
        );
      };

      // --- Only who manages the inventory, and only of their organization.
      for (const who of others) assert.equal((await ask(ana, who)).status, 403);
      assert.equal((await ask(ana, null)).status, 403);
      assert.equal((await ask(ana, outsider)).status, 404);
      assert.equal((await ask(stranger)).status, 404);
      assert.equal((await ask(randomUUID())).status, 404);
      assert.equal((await ask("nobody")).status, 404);

      // --- What the person holds now, and nothing else.
      const response = await ask(ana);
      assert.equal(response.headers.get("content-type"), "application/pdf");
      assert.equal(
        response.headers.get("content-disposition"),
        'attachment; filename="hoja-de-cargo.pdf"',
      );
      assert.equal(response.headers.get("cache-control"), "no-store");
      const text = await said(response);
      for (const part of [
        "Cuartel de la hoja",
        "Ana Pérez",
        "12.345.678-5",
        "H-KEPT",
        "31/01/2099",
      ])
        assert.ok(text.includes(spaceless(part)), `${part} in ${text}`);
      for (const part of ["H-BACK", "H-BETO", "Beto", "ajeno"])
        assert.ok(!text.includes(spaceless(part)), `${part} in ${text}`);
      assert.ok(
        (await said(await ask(nobody, administrator))).includes(
          spaceless("No tiene material asignado."),
        ),
      );

      // --- One at a time for an organization; another is not kept waiting.
      // A lock on what a sheet reads holds the first one inside its request.
      const waiting = async (count) => {
        const deadline = Date.now() + 3000;
        for (;;) {
          const [{ found }] = await db.$queryRaw`
            SELECT count(*)::int AS found FROM pg_stat_activity
            WHERE wait_event_type = 'Lock'
          `;
          if (found >= count) return;
          assert.ok(Date.now() < deadline, `${found} of ${count} waited`);
          await sleep(20);
        }
      };
      const held = [];
      await db.$transaction(
        async (tx) => {
          await tx.$executeRawUnsafe(
            'LOCK TABLE "Assignment" IN ACCESS EXCLUSIVE MODE',
          );
          held.push(ask(ana));
          await waiting(1);
          const turned = await ask(beto);
          assert.equal(turned.status, 503);
          assert.equal(turned.headers.get("retry-after"), "5");
          // Admitted, so it reaches the database and waits there too.
          held.push(ask(stranger, outsider, theirs));
          await waiting(2);
        },
        { timeout: 10000 },
      );
      for (const response of await Promise.all(held))
        assert.equal(response.status, 200);
      // The place is given back, after an answer and after a refusal.
      assert.equal((await ask(randomUUID())).status, 404);
      assert.equal((await ask(ana)).status, 200);
    });
    console.log("PASS person sheet");
    process.exitCode = 0;
  } finally {
    await db.$disconnect();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
