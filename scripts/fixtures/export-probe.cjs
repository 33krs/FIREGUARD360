if (process.env.FIREGUARD_TEST_ISOLATED !== "1") {
  throw new Error("An explicitly isolated test database is required");
}
// Fail unless the last line is reached.
process.exitCode = 1;
// The inventory as a spreadsheet over HTTP, against the database (I-12, E-06):
// who may ask for it, that it has what the list has for the same filters and
// every page of it, that it opens and says what is stored, and the date filters.
const console = require("node:console");
const assert = require("node:assert/strict");
const { Buffer } = require("node:buffer");
const { randomUUID } = require("node:crypto");
const { createRequire } = require("node:module");
const path = require("node:path");
const { URLSearchParams } = require("node:url");
const {
  answers,
  newMember,
  withApp,
  waitingOnLock,
} = require("./inventory-http.cjs");
const root = process.env.RUNTIME_DIR;
const load = (file) => require(path.join(root, file));
const { createDatabaseClient } = load("common/database.js");
const { assetSearchKey } = load("modules/inventario/dominio/asset-list.js");
const { readSheet } = createRequire(path.join(root, "package.json"))(
  "read-excel-file/node",
);

const COLUMNS =
  "codigo nombre categoria ubicacion marca modelo numero_serie estado fecha_adquisicion costo_clp vida_util_meses valor_residual_clp fecha_vencimiento asignado_a_rut contenedor_codigo valor_actual_clp".split(
    " ",
  );
const day = (text) => new Date(`${text}T00:00:00Z`);

(async () => {
  const db = createDatabaseClient(process.env.DATABASE_URL);
  try {
    const organization = async (name) =>
      (await db.organization.create({ data: { name } })).id;
    const ours = await organization("export");
    const theirs = await organization("export-other");
    const added = async (table, organizationId, data) =>
      (await db[table].create({ data: { organizationId, ...data } })).id;
    const named = (name) => ({ name, nameKey: randomUUID() });
    const place = await added("place", ours, named("Cuartel"));
    const hall = await added("place", ours, {
      ...named("Sala de Máquinas"),
      parentId: place,
    });
    const hoses = await added("category", ours, {
      ...named("Mangueras"),
      group: "MaterialMenor",
    });
    const carts = await added("category", ours, {
      ...named("Carros"),
      group: "MaterialMayor",
    });
    let made = 0;
    const row = (code, fields = {}) => {
      const record = {
        id: randomUUID(),
        organizationId: ours,
        code,
        codeKey: code.toLowerCase(),
        name: `Activo ${code}`,
        serialNumber: null,
        categoryId: hoses,
        placeId: hall,
        state: "OPERATIVO",
        qrToken: randomUUID(),
        createdAt: new Date(Date.UTC(2026, 0, 1) + made++ * 1000),
        ...fields,
      };
      return { ...record, searchKey: assetSearchKey(record) };
    };
    const asset = async (code, fields) =>
      (await db.asset.create({ data: row(code, fields) })).id;

    const keeper = await newMember(db, ours, "EncargadoMaterial");
    const administrator = await newMember(db, ours, "Administrador");
    const others = [
      await newMember(db, ours, "Consulta"),
      await newMember(db, ours, "Operador"),
    ];
    const stranger = await newMember(db, theirs, "Administrador");

    const cart = await asset("B-1", { categoryId: carts });
    // Everything filled in, with a text that a spreadsheet could run.
    const FORMULA = '=HYPERLINK("http://example.test","x")';
    const full = await asset("H-1", {
      name: FORMULA,
      brand: "+1+1",
      model: "@SUM(A1)",
      serialNumber: "-00123",
      acquisitionDate: day("2020-02-29"),
      expiryDate: day("2030-12-31"),
      cost: 999_999_999_999n,
      residualValue: 150_000n,
      usefulLifeMonths: 12,
    });
    const inside = await asset("H-2", {
      placeId: null,
      containerId: cart,
      // Before any day a spreadsheet has.
      acquisitionDate: day("1885-05-10"),
      expiryDate: day("2027-01-01"),
      name: "Raro \uFFFE & <b>",
    });
    await asset("H-3", {
      state: "DE_BAJA",
      decommissionedOn: day("2024-01-15"),
      decommissionReason: "Rota",
      cost: 10n,
      usefulLifeMonths: 1,
      acquisitionDate: day("2020-01-01"),
    });
    await asset("H-4", { deletedAt: new Date() });

    await withApp(async (call) => {
      const ask = (query = "", who = keeper, organizationId = ours) =>
        call(
          "GET",
          `/organizations/${organizationId}/exports/inventory${query}`,
          {
            cookie: who?.cookie,
          },
        );
      const sheet = async (query, who) => {
        const response = await ask(query, who);
        assert.equal(response.status, 200, query);
        return readSheet(Buffer.from(await response.arrayBuffer()));
      };
      const rows = async (query) =>
        (await sheet(query))
          .slice(1)
          .map((cells) =>
            Object.fromEntries(COLUMNS.map((name, at) => [name, cells[at]])),
          );
      const codes = async (query) =>
        (await rows(query)).map(({ codigo }) => codigo);
      const listed = async (query) => {
        const found = [];
        const params = new URLSearchParams(query);
        for (;;) {
          const page = await answers(
            await call("GET", `/organizations/${ours}/assets?${params}`, {
              cookie: keeper.cookie,
            }),
            200,
          );
          found.push(...page.assets.map(({ code }) => code));
          if (!page.nextCursor) return found;
          params.set("cursor", page.nextCursor);
        }
      };

      // --- Someone lends the hose out, through the API's own route.
      const holder = await added("person", ours, {
        ...named("Ana Pérez"),
        rut: "12345678-5",
      });
      await answers(
        await call("POST", `/organizations/${ours}/assets/${full}/movements`, {
          cookie: keeper.cookie,
          body: {
            kind: "assignment",
            operationId: randomUUID(),
            personId: holder,
          },
        }),
        201,
      );

      // --- Only who manages the inventory, and only of their organization.
      for (const who of others) assert.equal((await ask("", who)).status, 403);
      assert.equal((await ask("", null)).status, 403);
      assert.equal((await ask("", stranger)).status, 404);
      assert.equal((await ask("", administrator)).status, 200);

      // --- The file, as it is answered.
      const response = await ask();
      assert.equal(
        response.headers.get("content-type"),
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      );
      assert.equal(
        response.headers.get("content-disposition"),
        'attachment; filename="inventario.xlsx"',
      );
      assert.equal(response.headers.get("cache-control"), "no-store");
      const bytes = Buffer.from(await response.arrayBuffer());
      assert.equal(
        bytes.length,
        Number(response.headers.get("content-length")),
      );
      const read = await readSheet(bytes);
      assert.deepEqual(read[0], COLUMNS);

      // --- What it says of each asset.
      const [second, first, truck] = await rows();
      assert.deepEqual(first, {
        codigo: "H-1",
        nombre: FORMULA,
        categoria: "Mangueras",
        ubicacion: "Cuartel > Sala de Máquinas",
        marca: "+1+1",
        modelo: "@SUM(A1)",
        numero_serie: "-00123",
        estado: "OPERATIVO",
        fecha_adquisicion: day("2020-02-29"),
        costo_clp: 999_999_999_999,
        vida_util_meses: 12,
        valor_residual_clp: 150_000,
        fecha_vencimiento: day("2030-12-31"),
        asignado_a_rut: "12345678-5",
        contenedor_codigo: null,
        valor_actual_clp: 150_000,
      });
      assert.equal(second.codigo, "H-2");
      // What a sheet cannot hold is left out, and the file still opens.
      assert.equal(second.nombre, "Raro  & <b>");
      assert.equal(second.ubicacion, null);
      assert.equal(second.contenedor_codigo, "B-1");
      assert.equal(second.fecha_adquisicion, "10/05/1885");
      assert.equal(second.valor_actual_clp, "Sin datos");
      assert.equal(truck.codigo, "B-1");
      const [retired, ...rest] = await rows("?state=DE_BAJA");
      assert.equal(rest.length, 0);
      assert.equal(retired.codigo, "H-3");
      assert.equal(retired.valor_actual_clp, null);
      // No match is a sheet with its headers.
      assert.deepEqual(await sheet("?q=nada"), [COLUMNS]);

      // --- The same filters as the list, and the days of each date included.
      for (const [query, expected] of [
        ["acquiredFrom=2020-02-29", ["H-1"]],
        ["acquiredFrom=2020-03-01", []],
        ["acquiredTo=2020-02-29", ["H-2", "H-1"]],
        ["acquiredTo=2020-02-28", ["H-2"]],
        ["expiresFrom=2027-01-01&expiresTo=2030-12-31", ["H-2", "H-1"]],
        ["expiresFrom=2027-01-02&expiresTo=2030-12-30", []],
        ["expiresTo=2027-01-01&acquiredTo=1900-01-01", ["H-2"]],
        [`placeId=${place}`, ["H-2", "H-1", "B-1"]],
        [`containerId=${cart}`, ["H-2"]],
        [`categoryId=${carts}`, ["B-1"]],
        ["q=h-1", ["H-1"]],
      ]) {
        assert.deepEqual(await listed(query), expected, query);
        assert.deepEqual(await codes(`?${query}`), expected, query);
      }
      for (const query of [
        "acquiredFrom=2020-02-30",
        "acquiredFrom=29-02-2020",
        "acquiredTo=",
        "expiresFrom=2027-01-02&expiresTo=2027-01-01",
        "expiresFrom=2027-01-01&expiresFrom=2027-01-02",
        "state=OTRO",
      ]) {
        await answers(
          await call("GET", `/organizations/${ours}/assets?${query}`, {
            cookie: keeper.cookie,
          }),
          400,
          "Invalid request",
        );
        await answers(await ask(`?${query}`), 400, "Invalid request");
      }
      await answers(await ask("?cursor=x"), 400, "Invalid request");
      assert.equal(inside.length, 36);

      // --- Every page of a large inventory, one file at a time.
      await db.asset.createMany({
        data: Array.from({ length: 5000 }, (_, at) =>
          row(`L-${at}`, { cost: 1000n, usefulLifeMonths: 60 }),
        ),
      });
      // A lock on what the export reads holds the first one inside its request.
      let large;
      let refused;
      let started;
      await db.$transaction(
        async (tx) => {
          await tx.$executeRawUnsafe(
            'LOCK TABLE "Assignment" IN ACCESS EXCLUSIVE MODE',
          );
          started = Date.now();
          large = ask("?q=l-");
          await waitingOnLock(db, 1);
          refused = await ask("?q=l-");
        },
        { timeout: 10000 },
      );
      const done = await large;
      const took = Date.now() - started;
      assert.equal(done.status, 200);
      assert.equal(refused.status, 503);
      assert.equal(refused.headers.get("retry-after"), "5");
      const all = await readSheet(Buffer.from(await done.arrayBuffer()));
      assert.equal(all.length, 5001);
      console.log(`5000 assets in ${took} ms`);
      // The place is given back, after an answer and after a refusal.
      assert.equal((await ask("?state=OTRO")).status, 400);
      assert.equal((await ask("?q=nada")).status, 200);
      assert.equal(
        await db.auditEvent.count({
          where: { action: { contains: "export" } },
        }),
        0,
      );
    });
    console.log("PASS export");
    process.exitCode = 0;
  } finally {
    await db.$disconnect();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
