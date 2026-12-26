if (process.env.FIREGUARD_TEST_ISOLATED !== "1") {
  throw new Error("An explicitly isolated test database is required");
}
// Fail unless the last line is reached.
process.exitCode = 1;
// The history of an asset over HTTP, against the database (S4, S6.7, I-12 for
// PDF): who may ask for it, and that it says everything that was recorded.
const console = require("node:console");
const assert = require("node:assert/strict");
const { Buffer } = require("node:buffer");
const { randomUUID } = require("node:crypto");
const path = require("node:path");
const {
  newMember,
  answers,
  withApp,
  waitingOnLock,
} = require("./inventory-http.cjs");
const { readSheet } = require("./pdf-labels.cjs");
const root = process.env.RUNTIME_DIR;
const load = (file) => require(path.join(root, file));
const { createDatabaseClient } = load("common/database.js");
const { assetSearchKey } = load("modules/inventario/dominio/asset-list.js");
const { calendarDayIn } = load("modules/mantenciones/dominio/dates.js");

const spaceless = (text) => text.replace(/\s/g, "");
const written = (date) =>
  new Intl.DateTimeFormat("es-CL", {
    timeZone: "America/Santiago",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  })
    .format(date)
    .replaceAll("-", "/");

(async () => {
  const db = createDatabaseClient(process.env.DATABASE_URL);
  try {
    const organization = async (name) =>
      (await db.organization.create({ data: { name } })).id;
    const ours = await organization("Cuartel del historial");
    const theirs = await organization("Cuartel de al lado");
    const added = async (table, organizationId, data) =>
      (await db[table].create({ data: { organizationId, ...data } })).id;
    const named = (name) => ({ name, nameKey: randomUUID() });
    const station = await added("place", ours, named("Cuartel Central"));
    const store = await added("place", ours, {
      ...named("Bodega"),
      parentId: station,
    });
    const hoses = await added("category", ours, {
      ...named("Mangueras"),
      group: "MaterialMenor",
    });
    const trucks = await added("category", ours, {
      ...named("Carros"),
      group: "MaterialMayor",
    });
    const theirPlace = await added("place", theirs, named("Patio"));
    const theirCategory = await added("category", theirs, {
      ...named("Ajena"),
      group: "MaterialMenor",
    });
    const asset = async (
      code,
      {
        organizationId = ours,
        categoryId = hoses,
        placeId = store,
        ...fields
      } = {},
    ) => {
      const record = {
        code,
        codeKey: code.toLowerCase(),
        name: `Activo ${code}`,
        serialNumber: null,
        categoryId,
        placeId,
        state: "OPERATIVO",
        qrToken: randomUUID(),
        ...fields,
      };
      return added("asset", organizationId, {
        ...record,
        searchKey: assetSearchKey(record),
      });
    };
    const person = (name, rut) =>
      added("person", ours, { ...named(name), rut });
    const ana = await person("Ana Pérez", "12345678-5");
    const beto = await person("Beto Soto", "9876543-3");

    const keeper = await newMember(db, ours, "EncargadoMaterial");
    const administrator = await newMember(db, ours, "Administrador");
    const others = [
      await newMember(db, ours, "Consulta"),
      await newMember(db, ours, "Operador"),
    ];
    const outsider = await newMember(db, theirs, "Administrador");
    // So that the signature of an inspection has a name.
    const user = await db.user.findFirst({ where: { accountId: keeper.id } });
    await added("person", ours, {
      ...named("Carla Díaz"),
      rut: "11111111-1",
      userId: user.id,
    });

    const hose = await asset("H-1", {
      brand: "Rosenbauer",
      serialNumber: "SN-9",
    });
    const truck = await asset("B-1", { categoryId: trucks, placeId: station });
    const neighbour = await asset("H-2");
    const foreign = await asset("X-1", {
      organizationId: theirs,
      categoryId: theirCategory,
      placeId: theirPlace,
    });
    const blank = await asset("H-3");

    await withApp(async (call) => {
      const post = async (to, body, status = 201) =>
        answers(
          await call("POST", `/organizations/${ours}${to}`, {
            cookie: keeper.cookie,
            body,
          }),
          status,
        );
      const move = (assetId, body) =>
        post(`/assets/${assetId}/movements`, {
          operationId: randomUUID(),
          ...body,
        });
      await move(hose, {
        kind: "assignment",
        personId: ana,
        dueOn: "2099-01-31",
        note: "Para la guardia",
      });
      await move(hose, { kind: "return" });
      await move(hose, { kind: "transfer", containerId: truck });
      await move(hose, { kind: "transfer", placeId: store });
      await move(neighbour, { kind: "assignment", personId: beto });

      await answers(
        await call(
          "PUT",
          `/organizations/${ours}/maintenance/checklists/${hoses}`,
          {
            cookie: keeper.cookie,
            body: {
              items: [{ text: "Presión", critical: true }, { text: "Pintura" }],
            },
          },
        ),
        200,
      );
      await post("/maintenance/inspections", {
        operationId: randomUUID(),
        assetId: hose,
        version: 1,
        results: [
          { answer: "NO_CUMPLE", note: "Pierde presión" },
          { answer: "CUMPLE" },
        ],
      });
      const { id: mistake } = (
        await post("/maintenance/orders", {
          kind: "corrective",
          assetId: hose,
          reason: "Orden repetida",
        })
      ).order;
      await post(`/maintenance/orders/${mistake}/cancel`, {}, 200);
      // The API's day: UTC's is already tomorrow late in the evening in Chile.
      const today = calendarDayIn(new Date());
      const open = await db.workOrder.findFirst({
        where: { assetId: hose, status: "ABIERTA" },
      });
      await post(
        `/maintenance/orders/${open.id}/complete`,
        { doneOn: today },
        200,
      );

      const ask = (assetId, who = keeper, organizationId = ours) =>
        call(
          "GET",
          `/organizations/${organizationId}/assets/${assetId}/history`,
          { cookie: who?.cookie },
        );
      const said = async (response) => {
        assert.equal(response.status, 200);
        const pages = readSheet(Buffer.from(await response.arrayBuffer()));
        return spaceless(
          pages.flatMap(({ texts }) => texts.map(({ text }) => text)).join(""),
        );
      };
      const includes = (text, parts) => {
        for (const part of parts)
          assert.ok(text.includes(spaceless(part)), `${part} in ${text}`);
      };
      const excludes = (text, parts) => {
        for (const part of parts)
          assert.ok(!text.includes(spaceless(part)), `${part} in ${text}`);
      };

      // --- Only who manages the inventory, and only of their organization.
      for (const who of others)
        assert.equal((await ask(hose, who)).status, 403);
      assert.equal((await ask(hose, null)).status, 403);
      assert.equal((await ask(hose, outsider)).status, 404);
      assert.equal((await ask(foreign)).status, 404);
      assert.equal((await ask(randomUUID())).status, 404);
      assert.equal((await ask("nothing")).status, 404);

      // --- Everything that was recorded of this asset, and of no other.
      const response = await ask(hose);
      assert.equal(response.headers.get("content-type"), "application/pdf");
      assert.equal(
        response.headers.get("content-disposition"),
        'attachment; filename="historial-del-activo.pdf"',
      );
      assert.equal(response.headers.get("cache-control"), "no-store");
      const day = written(new Date());
      const text = await said(response);
      includes(text, [
        "Cuartel del historial",
        "Código: H-1",
        "Nombre: Activo H-1",
        "Categoría: Mangueras",
        "Marca: Rosenbauer",
        "Número de serie: SN-9",
        "Estado: Operativo",
        `Fecha: ${day}`,
        "A Ana Pérez. Devolución comprometida: 31/01/2099.",
        "Para la guardia",
        "De Ana Pérez.",
        "De Cuartel Central > Bodega a Carro B-1.",
        "De Carro B-1 a Cuartel Central > Bodega.",
        "Orden repetida",
        "Anulada",
        "Correctiva",
        `Realizada el ${today.split("-").reverse().join("/")}`,
        "Reprobada",
        "Firmada por Carla Díaz (Encargado de material)",
        "No cumple (crítico): Presión",
        "Pierde presión",
        "Cumple: Pintura",
      ]);
      excludes(text, ["H-2", "Beto", "X-1", "al lado", "Fecha de baja"]);
      includes(await said(await ask(blank, administrator)), [
        "No tiene movimientos.",
        "No tiene órdenes de trabajo.",
        "No tiene inspecciones.",
      ]);
      includes(await said(await ask(foreign, outsider, theirs)), ["X-1"]);

      // --- One document at a time for an organization, of either kind.
      const sheet = () =>
        call("GET", `/organizations/${ours}/people/${ana}/holdings/sheet`, {
          cookie: keeper.cookie,
        });
      for (const [first, second] of [
        [() => ask(hose), sheet],
        [sheet, () => ask(hose)],
      ]) {
        let held;
        await db.$transaction(
          async (tx) => {
            await tx.$executeRawUnsafe(
              'LOCK TABLE "Assignment" IN ACCESS EXCLUSIVE MODE',
            );
            held = first();
            await waitingOnLock(db, 1);
            const turned = await second();
            assert.equal(turned.status, 503);
            assert.equal(turned.headers.get("retry-after"), "5");
          },
          { timeout: 10000 },
        );
        assert.equal((await held).status, 200);
      }

      // --- A retired asset keeps its history, and says when and why.
      await post(
        `/assets/${hose}/decommission`,
        { decommissionedOn: today, decommissionReason: "Se rompió" },
        200,
      );
      includes(await said(await ask(hose)), [
        "Estado: De baja",
        `Fecha de baja: ${today.split("-").reverse().join("/")}`,
        "Motivo: Se rompió",
        "Orden repetida",
      ]);
      // A deleted one was a mistake, and has no history to print.
      await db.asset.update({
        where: { id: blank },
        data: { deletedAt: new Date() },
      });
      assert.equal((await ask(blank)).status, 404);
    });
    console.log("PASS asset history");
    process.exitCode = 0;
  } finally {
    await db.$disconnect();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
