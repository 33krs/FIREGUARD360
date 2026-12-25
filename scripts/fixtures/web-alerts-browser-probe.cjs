if (process.env.FIREGUARD_TEST_ISOLATED !== "1") {
  throw new Error("An explicitly isolated test database is required");
}
// Fail unless the last line is reached: an event loop that empties early would
// otherwise exit as a success.
process.exitCode = 1;
// The inbox of alerts, end to end (E-03): a periodic inspection that fails
// shows up in "Avisos" and leaves once its corrective order is done, in the
// real API, the real Vite dev server and Chromium.
const console = require("node:console");
const assert = require("node:assert/strict");
const path = require("node:path");
const { accounts, onPage, startWeb } = require("./web-harness.cjs");
const root = process.env.RUNTIME_DIR;
const { createDatabaseClient } = require(path.join(root, "common/database.js"));
const { seedStartingCategories } = require(
  path.join(root, "modules/inventario/aplicacion/starting-categories.js"),
);
const { issueQrToken } = require(
  path.join(root, "modules/inventario/dominio/qr-token.js"),
);

const NOTHING = "No hay avisos vigentes.";
const FAILURES = "Inspecciones con falla crítica";
const EXPIRIES = "Activos por vencer o vencidos";

(async () => {
  const db = createDatabaseClient(process.env.DATABASE_URL);
  let web;
  try {
    const person = await accounts(db);
    const admin = await person([["Cuartel (avisos)", "Administrador"]]);
    const [station] = admin.organizations;
    const reader = await person([]);
    await db.user.create({
      data: {
        organizationId: station.id,
        accountId: reader.id,
        role: "Consulta",
      },
    });
    await seedStartingCategories(db, station.id);
    const hoses = await db.category.findFirstOrThrow({
      where: { organizationId: station.id, name: "Manguera" },
    });
    const store = await db.place.create({
      data: { organizationId: station.id, name: "Bodega", nameKey: "bodega" },
    });
    await db.checklist.create({
      data: {
        organizationId: station.id,
        categoryId: hoses.id,
        items: [{ text: "Presión del acople", critical: true }],
      },
    });
    const hose = await db.asset.create({
      data: {
        organizationId: station.id,
        categoryId: hoses.id,
        placeId: store.id,
        code: "H-1",
        codeKey: "h-1",
        name: "Manguera A",
        state: "OPERATIVO",
        qrToken: issueQrToken(),
      },
    });

    web = await startWeb(db);
    const { origin, quiet, newPage } = web;
    const page = await newPage();
    const ui = onPage(() => page, origin);
    const { heading, says, label, button, link, at, fits } = ui;
    const home = `/organizaciones/${station.id}`;
    const inbox = `${home}/avisos`;
    const region = (name) => page.getByRole("region", { name, exact: true });
    const open = async (route) => {
      await page.goto(`${origin}${route}`);
      await quiet();
    };

    // --- Nothing to warn about yet, reached from the menu.
    await page.goto(`${origin}${home}`);
    await at("/ingresar");
    await ui.signIn(admin);
    await ui.inside(station.name);
    await link("Avisos").click();
    await at(inbox);
    await heading("Avisos");
    await says(NOTHING);
    assert.equal(await link("Avisos").getAttribute("aria-current"), "page");
    assert.equal(await link("Activos").getAttribute("aria-current"), null);
    await fits();

    // --- The periodic inspection fails on a critical item (E-03).
    await open(`${home}/activos/${hose.id}`);
    await button("Inspeccionar").click();
    await page
      .getByRole("group", { name: /Presión del acople/ })
      .getByLabel("No cumple", { exact: true })
      .check();
    await label("Nota del ítem 1").fill("Pierde presión");
    await button("Registrar inspección").click();
    await says(
      "Se registró la inspección: reprobada. Se abrió una orden correctiva y el activo queda en mantención.",
    );
    // What the inbox held is read again, without reloading the page.
    await link("Avisos").click();
    await at(inbox);
    const failed = region(FAILURES).getByRole("listitem");
    await failed.getByText("Falló la inspección del").waitFor();
    assert.equal(await failed.count(), 1);
    assert.equal(await page.getByText(NOTHING).count(), 0);
    await fits();

    // --- An expired asset is listed under its own heading.
    await db.asset.update({
      where: { id: hose.id },
      data: { expiryDate: new Date("2020-01-15T00:00:00Z") },
    });
    await open(inbox);
    await region(EXPIRIES).getByText("Venció el").waitFor();
    await region(FAILURES)
      .getByRole("link", { name: "H-1 — Manguera A" })
      .click();
    await at(`${home}/activos/${hose.id}`);

    // --- Once the corrective order is done, its alert is gone.
    await db.workOrder.updateMany({
      where: { organizationId: station.id, status: "ABIERTA" },
      data: {
        status: "REALIZADA",
        doneOn: new Date(),
        closedAt: new Date(),
        closedByAccountId: admin.id,
      },
    });
    await open(inbox);
    await region(EXPIRIES).waitFor();
    assert.equal(await region(FAILURES).count(), 0);

    // --- Whoever may only read sees it too.
    await button("Cerrar sesión").click();
    await at("/ingresar");
    await ui.signIn(reader);
    await ui.inside(station.name);
    await link("Avisos").click();
    await region(EXPIRIES).getByText("Venció el").waitFor();

    assert.deepEqual(web.problems, []);
    console.log("PASS web alerts browser");
    process.exitCode = 0;
  } finally {
    await web?.close();
    await db.$disconnect();
  }
})().catch((error) => {
  console.error(error);
});
