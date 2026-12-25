if (process.env.FIREGUARD_TEST_ISOLATED !== "1") {
  throw new Error("An explicitly isolated test database is required");
}
// Fail unless the last line is reached: an event loop that empties early would
// otherwise exit as a success.
process.exitCode = 1;
// The valuation over HTTP (S2, S6.1, S6.7): what an asset and an inventory are
// worth today, who may read it, and nothing of another organization.
const console = require("node:console");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const path = require("node:path");
const { newMember, withApp } = require("./inventory-http.cjs");
const root = process.env.RUNTIME_DIR;
const load = (file) => require(path.join(root, file));
const { createDatabaseClient } = load("common/database.js");
const { addMonths, calendarDayIn } = load(
  "modules/mantenciones/dominio/dates.js",
);
// Half a life of twelve months, counted back from today and early in the month,
// so that the run may cross midnight.
const [year, month] = calendarDayIn(new Date()).split("-");
const acquisitionDate = new Date(
  `${addMonths(`${year}-${month}-01`, -6)}T00:00:00Z`,
);

(async () => {
  const db = createDatabaseClient(process.env.DATABASE_URL);
  try {
    const organization = async () => {
      const { id } = await db.organization.create({
        data: { name: `valuation ${randomUUID()}` },
      });
      const owned = { organizationId: id };
      const category = await db.category.create({
        data: { ...owned, group: "EppEra", name: "C", nameKey: randomUUID() },
      });
      const place = await db.place.create({
        data: { ...owned, name: "P", nameKey: randomUUID() },
      });
      const asset = (code, fields = {}) =>
        db.asset.create({
          data: {
            ...owned,
            code,
            codeKey: randomUUID(),
            name: `Activo ${code}`,
            categoryId: category.id,
            placeId: place.id,
            state: "OPERATIVO",
            qrToken: randomUUID(),
            acquisitionDate,
            cost: 1_200_000n,
            usefulLifeMonths: 12,
            ...fields,
          },
        });
      return { id, asset };
    };
    const ours = await organization();
    const theirs = await organization();
    const empty = await organization();
    const half = await ours.asset("A-1");
    await ours.asset("A-2", {
      state: "EN_MANTENCION",
      usefulLifeMonths: 3,
      residualValue: 50_000n,
    });
    const unknown = await ours.asset("A-3", { cost: null });
    const retired = await ours.asset("A-4", {
      state: "DE_BAJA",
      decommissionedOn: new Date(),
      decommissionReason: "rota",
    });
    const deleted = await ours.asset("A-5", { deletedAt: new Date() });
    const foreign = await theirs.asset("Z-1");
    const stranger = await newMember(db, theirs.id, "Administrador");
    const nobody = await newMember(db, empty.id, "Consulta");

    await withApp(async (call) => {
      const read = (route, who, organizationId = ours.id) =>
        call("GET", `/organizations/${organizationId}/${route}`, {
          cookie: who?.cookie,
        });
      const valued = async (...args) => {
        const response = await read(...args);
        assert.equal(response.status, 200);
        assert.equal(response.headers.get("cache-control"), "no-store");
        return (await response.json()).valuation;
      };
      const one = ({ id }) => `assets/${id}/valuation`;

      let reader;
      for (const role of [
        "Administrador",
        "EncargadoMaterial",
        "Operador",
        "Consulta",
      ]) {
        reader = await newMember(db, ours.id, role);
        // The retired and the deleted are left out, and are not "no data".
        assert.deepEqual(await valued("valuation", reader), {
          total: 650_000,
          valued: 2,
          withoutData: 1,
        });
        assert.deepEqual(await valued(one(half), reader), {
          currentValue: 600_000,
        });
      }
      for (const asset of [unknown, retired])
        assert.deepEqual(await valued(one(asset), reader), {
          currentValue: null,
        });
      assert.deepEqual(await valued("valuation", nobody, empty.id), {
        total: 0,
        valued: 0,
        withoutData: 0,
      });
      for (const route of ["valuation", one(half)]) {
        assert.equal((await read(route, undefined)).status, 403);
        assert.equal((await read(route, stranger)).status, 404);
      }
      for (const id of [foreign.id, deleted.id, randomUUID(), "x"])
        assert.equal((await read(one({ id }), reader)).status, 404);
    });
    console.log("PASS valuation");
    process.exitCode = 0;
  } finally {
    await db.$disconnect();
  }
})().catch((error) => {
  console.error(error);
});
