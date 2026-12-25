if (process.env.FIREGUARD_TEST_ISOLATED !== "1") {
  throw new Error("An explicitly isolated test database is required");
}
// Fail unless the last line is reached: an event loop that empties early would
// otherwise exit as a success.
process.exitCode = 1;
// What an asset and the inventory are worth (S2, S6.1), in the real API, the
// real Vite dev server and Chromium, seen by someone who may only read.
const console = require("node:console");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const path = require("node:path");
const { accounts, onPage, startWeb } = require("./web-harness.cjs");
const root = process.env.RUNTIME_DIR;
const { createDatabaseClient } = require(path.join(root, "common/database.js"));
const { issueQrToken } = require(
  path.join(root, "modules/inventario/dominio/qr-token.js"),
);

(async () => {
  const db = createDatabaseClient(process.env.DATABASE_URL);
  let web;
  try {
    const person = await accounts(db);
    const reader = await person([["Cuartel (valor)", "Consulta"]]);
    const [station] = reader.organizations;
    const owned = { organizationId: station.id };
    const category = await db.category.create({
      data: { ...owned, group: "EppEra", name: "Eq", nameKey: randomUUID() },
    });
    const place = await db.place.create({
      data: { ...owned, name: "Bodega", nameKey: randomUUID() },
    });
    const asset = (code, fields = {}) =>
      db.asset.create({
        data: {
          ...owned,
          code,
          codeKey: code.toLowerCase(),
          name: `Activo ${code}`,
          categoryId: category.id,
          placeId: place.id,
          state: "OPERATIVO",
          qrToken: issueQrToken(),
          ...fields,
        },
      });
    // Past its useful life, so the day of the run does not matter.
    const old = await asset("V-1", {
      cost: 1_850_000n,
      residualValue: 150_000n,
      usefulLifeMonths: 12,
      acquisitionDate: new Date("2020-01-15T00:00:00Z"),
    });
    const unknown = await asset("V-2");
    const retired = await asset("V-3", {
      state: "DE_BAJA",
      decommissionedOn: new Date("2024-01-15T00:00:00Z"),
      decommissionReason: "Rota",
    });

    web = await startWeb(db);
    const { origin, quiet, newPage } = web;
    const page = await newPage();
    const ui = onPage(() => page, origin);
    const { heading, says, link, at, fits } = ui;
    const home = `/organizaciones/${station.id}`;
    const field = (term) =>
      page
        .locator("dl > div")
        .filter({ has: page.getByText(term, { exact: true }) })
        .locator("dd");
    const open = async ({ id }) => {
      await page.goto(`${origin}${home}/activos/${id}`);
      await quiet();
    };

    await page.goto(`${origin}${home}`);
    await at("/ingresar");
    await ui.signIn(reader);
    await ui.inside(station.name);
    await link("Reportes").click();
    await at(`${home}/reportes`);
    await heading("Reportes");
    await says("$150.000");
    await says("Suma 1 activo. 1 activo quedó afuera por falta de datos.");
    assert.equal(await link("Reportes").getAttribute("aria-current"), "page");
    assert.equal(await link("Activos").getAttribute("aria-current"), null);
    await fits();

    await open(old);
    assert.equal(await field("Valor actual").innerText(), "$150.000");
    await open(unknown);
    assert.equal(await field("Valor actual").innerText(), "Sin datos");
    await open(retired);
    await field("Fecha de la baja").waitFor();
    assert.equal(await field("Valor actual").count(), 0);

    assert.deepEqual(web.problems, []);
    console.log("PASS web valuation browser");
    process.exitCode = 0;
  } finally {
    await web?.close();
    await db.$disconnect();
  }
})().catch((error) => {
  console.error(error);
});
