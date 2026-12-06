if (process.env.FIREGUARD_TEST_ISOLATED !== "1") {
  throw new Error("An explicitly isolated test database is required");
}
// Fail unless the last line is reached: an event loop that empties early would
// otherwise exit as a success.
process.exitCode = 1;
// The checklists and the inspections, end to end (E-03): keeping the checklist
// of a category, inspecting an asset against it, a critical failure that puts
// the asset in maintenance and opens a corrective order, a checklist that
// changed under the form, and what each role is offered, in the real API, the
// real Vite dev server and Chromium.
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

const NO_CHECKLIST =
  "La categoría de este activo no tiene pauta de inspección, así que no se puede inspeccionar.";
const NO_INSPECTIONS = "Todavía no tiene inspecciones.";
const PASSED_WITH_FAILURE =
  "Se registró la inspección: aprobada. Hay ítems que no cumplen, pero ninguno es crítico: no se abrió ninguna orden.";
const FAILED =
  "Se registró la inspección: reprobada. Se abrió una orden correctiva y el activo queda en mantención.";

(async () => {
  const db = createDatabaseClient(process.env.DATABASE_URL);
  let web;
  try {
    const person = await accounts(db);
    const admin = await person([["Cuartel (pautas)", "Administrador"]]);
    const [station] = admin.organizations;
    const [elsewhere] = (
      await person([["Otro cuartel (pautas)", "Administrador"]])
    ).organizations;
    const member = async (role) => {
      const account = await person([]);
      await db.user.create({
        data: { organizationId: station.id, accountId: account.id, role },
      });
      return account;
    };
    const keeper = await member("EncargadoMaterial");
    const operator = await member("Operador");
    const reader = await member("Consulta");

    await seedStartingCategories(db, station.id);
    await seedStartingCategories(db, elsewhere.id);
    const category = (name, organizationId = station.id) =>
      db.category.findFirstOrThrow({ where: { organizationId, name } });
    const hoses = await category("Manguera");
    const helmets = await category("Casco");
    const foreignHoses = await category("Manguera", elsewhere.id);
    const store = await db.place.create({
      data: { organizationId: station.id, name: "Bodega", nameKey: "bodega" },
    });
    const stored = (code, name, categoryId, data = {}) =>
      db.asset.create({
        data: {
          organizationId: station.id,
          categoryId,
          placeId: store.id,
          code,
          codeKey: code.toLowerCase(),
          name,
          state: "OPERATIVO",
          qrToken: issueQrToken(),
          ...data,
        },
      });
    const hoseA = await stored("H-1", "Manguera A", hoses.id);
    const hoseB = await stored("H-2", "Manguera B", hoses.id);
    const retired = await stored("H-3", "Manguera de baja", hoses.id, {
      state: "DE_BAJA",
      decommissionedOn: new Date("2026-01-02T00:00:00Z"),
      decommissionReason: "Baja del probe",
    });
    const helmet = await stored("C-1", "Casco de rescate", helmets.id);
    const stateOf = async (asset) =>
      (await db.asset.findUniqueOrThrow({ where: { id: asset.id } })).state;
    const checklistOf = (categoryId) =>
      db.checklist.findUnique({
        where: {
          organizationId_categoryId: {
            organizationId: station.id,
            categoryId,
          },
        },
      });
    const inspections = (where = {}) =>
      db.inspection.findMany({
        where: { organizationId: station.id, ...where },
        orderBy: { inspectedAt: "asc" },
      });
    const orders = (where = {}) =>
      db.workOrder.findMany({
        where: { organizationId: station.id, ...where },
        orderBy: { openedAt: "asc" },
      });

    web = await startWeb(db);
    const { origin, asked, quiet, newPage } = web;
    const page = await newPage();
    const ui = onPage(() => page, origin);
    const { heading, alerts, says, label, button, link, at, fits } = ui;
    const home = `/organizaciones/${station.id}`;
    const section = `${home}/mantenciones`;
    const checklists = `${section}/pautas`;
    const assetPage = (asset) => `${home}/activos/${asset.id}`;

    const notice = (text) =>
      page.getByRole("status").filter({ hasText: text }).waitFor();
    const none = async (...locators) => {
      for (const locator of locators)
        assert.equal(await locator.count(), 0, `${page.url()} ${locator}`);
    };
    const takesFocus = async (locator) => {
      const element = await locator.elementHandle();
      await page.waitForFunction(
        (target) => target === globalThis.document.activeElement,
        element,
      );
    };
    /** How many requests of that kind went to the checklists or inspections. */
    const sent = (verb, what) =>
      asked.filter(
        (line) =>
          line.startsWith(`${verb} `) &&
          line.includes(`/organizations/${station.id}/maintenance/${what}`),
      ).length;
    const open = async (route) => {
      await page.goto(`${origin}${route}`);
      await quiet();
    };
    const signOut = async () => {
      await button("Cerrar sesión").click();
      await at("/ingresar");
    };
    const region = (name) => page.getByRole("region", { name, exact: true });
    const inspectionsRegion = () => region("Inspecciones");
    const group = (name) => page.getByRole("group", { name });
    const answer = (item, text) =>
      group(item).getByLabel(text, { exact: true }).check();
    const menu = () => page.getByRole("navigation", { name: "Mantenciones" });

    // --- The checklists of the categories, for who keeps maintenance.
    await page.goto(`${origin}${home}`);
    await at("/ingresar");
    await ui.signIn(admin);
    await ui.inside(station.name);
    await open(section);
    await menu().getByRole("link", { name: "Pautas" }).click();
    await heading("Pautas de inspección");
    await says("Material Mayor");
    assert.equal(
      await link("Ver la pauta de Manguera").getAttribute("href"),
      `${checklists}/${hoses.id}`,
    );
    await link("Ver la pauta de Manguera").click();
    await heading("Pauta de Manguera");
    await says("Esta categoría todavía no tiene pauta.");
    await fits();

    // --- What is wrong is said before anything is sent.
    await button("Guardar").click();
    await says("Escriba el ítem.");
    await alerts("No se guardó. Revise los campos marcados.");
    await takesFocus(label("Ítem 1"));
    assert.equal(sent("PUT", "checklists"), 0);

    // --- Items are added, marked, moved and removed.
    await label("Ítem 1").fill("Estado del empaque");
    await button("Agregar ítem").click();
    await label("Ítem 2").fill("Presión del acople");
    await label("Ítem crítico 2").check();
    await button("Agregar ítem").click();
    await label("Ítem 3").fill("Limpieza");
    await button("Quitar el ítem 3").click();
    await takesFocus(button("Agregar ítem"));
    await none(label("Ítem 3"));
    await button("Subir el ítem 2").click();
    assert.equal(await label("Ítem 1").inputValue(), "Presión del acople");
    assert.equal(await label("Ítem crítico 1").isChecked(), true);
    assert.equal(await label("Ítem 2").inputValue(), "Estado del empaque");
    assert.equal(await label("Ítem crítico 2").isChecked(), false);
    await button("Bajar el ítem 2").waitFor();
    assert.equal(await button("Subir el ítem 1").isDisabled(), true);
    assert.equal(await button("Bajar el ítem 2").isDisabled(), true);
    // Moved back: the checklist is the other way round.
    await button("Bajar el ítem 1").click();
    assert.equal(await label("Ítem 1").inputValue(), "Estado del empaque");
    await button("Guardar").click();
    await at(checklists);
    await notice("Pauta guardada.");
    assert.equal(sent("PUT", "checklists"), 1);
    const kept = await checklistOf(hoses.id);
    assert.equal(kept.version, 1);
    assert.deepEqual(kept.items, [
      { text: "Estado del empaque", critical: false },
      { text: "Presión del acople", critical: true },
    ]);
    // Opened again, it says which version it is, and replacing it adds one.
    await link("Ver la pauta de Manguera").click();
    await heading("Pauta de Manguera");
    await says(/Versión 1, guardada el/);
    assert.equal(await label("Ítem 2").inputValue(), "Presión del acople");
    assert.equal(await label("Ítem crítico 2").isChecked(), true);
    await button("Guardar").click();
    await at(checklists);
    await notice("Pauta guardada.");
    assert.equal((await checklistOf(hoses.id)).version, 2);
    // A category of another organization is not found.
    await open(`${checklists}/${foreignHoses.id}`);
    await heading("Categoría no encontrada");
    await open(`${checklists}/no-es-una-categoria`);
    await heading("Categoría no encontrada");

    // --- A category with no checklist cannot be inspected; who keeps the
    // maintenance is told where to make it.
    await open(assetPage(helmet));
    await heading("Casco de rescate");
    await inspectionsRegion().getByText(NO_INSPECTIONS).waitFor();
    await button("Inspeccionar").click();
    await says(NO_CHECKLIST);
    assert.equal(
      await link("Crear la pauta de la categoría").getAttribute("href"),
      `${checklists}/${helmets.id}`,
    );
    await button("Cancelar").click();
    await takesFocus(button("Inspeccionar"));

    // --- The operator inspects, and does not keep the checklists.
    await signOut();
    await ui.signIn(operator);
    await ui.inside(station.name);
    await open(section);
    await none(menu().getByRole("link", { name: "Pautas" }));
    await open(checklists);
    await says("Su rol no permite hacer cambios en las mantenciones.");
    await open(assetPage(helmet));
    await button("Inspeccionar").click();
    await says(NO_CHECKLIST);
    await none(link("Crear la pauta de la categoría"));
    await button("Cancelar").click();

    await open(assetPage(hoseA));
    await heading("Manguera A");
    await inspectionsRegion().getByText(NO_INSPECTIONS).waitFor();
    await button("Inspeccionar").click();
    await group(/Estado del empaque/).waitFor();
    await group(/Presión del acople/)
      .getByText("Crítico")
      .waitFor();
    await fits();
    // Nothing is chosen for the person.
    await button("Registrar inspección").click();
    await page.getByText("Elija una respuesta.").first().waitFor();
    await alerts("No se registró la inspección. Revise los campos marcados.");
    assert.equal(await page.getByText("Elija una respuesta.").count(), 2);
    await takesFocus(
      group(/Estado del empaque/)
        .getByRole("radio")
        .first(),
    );
    assert.equal(sent("POST", "inspections"), 0);
    // A failure cannot do without its note.
    await answer(/Estado del empaque/, "No cumple");
    await answer(/Presión del acople/, "Cumple");
    await button("Registrar inspección").click();
    await says("Escriba por qué no cumple.");
    await takesFocus(label("Nota del ítem 1"));
    assert.equal(sent("POST", "inspections"), 0);

    // --- A failure that is not critical is kept, and opens nothing.
    await label("Nota del ítem 1").fill("Empaque agrietado");
    await button("Registrar inspección").click();
    await notice(PASSED_WITH_FAILURE);
    assert.equal(sent("POST", "inspections"), 1);
    const [passed] = await inspections();
    assert.equal(passed.outcome, "APROBADA");
    assert.equal(passed.inspectorRole, "Operador");
    assert.equal(passed.inspectorAccountId, operator.id);
    assert.equal(passed.correctiveOrderId, null);
    assert.deepEqual(passed.results, [
      {
        text: "Estado del empaque",
        critical: false,
        answer: "NO_CUMPLE",
        note: "Empaque agrietado",
      },
      {
        text: "Presión del acople",
        critical: true,
        answer: "CUMPLE",
        note: null,
      },
    ]);
    assert.equal(await stateOf(hoseA), "OPERATIVO");
    assert.equal((await orders()).length, 0);
    const entry = (outcome) =>
      page.locator("details").filter({ hasText: outcome });
    await entry("Aprobada").locator("summary").waitFor();
    await entry("Aprobada").locator("summary").click();
    await entry("Aprobada")
      .getByText(/Firmada por una cuenta con el rol Operador\./)
      .waitFor();
    await entry("Aprobada")
      .getByText(/No cumple.*Empaque agrietado/)
      .waitFor();

    // --- A critical failure: the asset goes to maintenance and an order opens.
    await button("Inspeccionar").click();
    await answer(/Estado del empaque/, "Cumple");
    await answer(/Presión del acople/, "No cumple");
    await label("Nota del ítem 2").fill("Pierde presión");
    await button("Registrar inspección").click();
    await notice(FAILED);
    assert.equal(sent("POST", "inspections"), 2);
    const [, failed] = await inspections();
    assert.equal(failed.outcome, "REPROBADA");
    const [opened] = await orders();
    assert.equal(failed.correctiveOrderId, opened.id);
    assert.deepEqual(
      [opened.kind, opened.status, opened.assetId],
      ["CORRECTIVA", "ABIERTA", hoseA.id],
    );
    assert.match(
      opened.reason,
      /^Inspección reprobada\. Ítems críticos que no cumplen: Presión del acople$/,
    );
    assert.equal(await stateOf(hoseA), "EN_MANTENCION");
    // What is shown was read again: the asset, its open order and the history.
    await page.locator("dd").filter({ hasText: "En mantención" }).waitFor();
    await region("Mantención").getByText("Inspección reprobada.").waitFor();
    await entry("Reprobada").locator("summary").click();
    await entry("Reprobada").getByText("Abrió una orden correctiva.").waitFor();
    // The order is in the history of orders of the asset.
    await entry("Reprobada")
      .getByRole("link", { name: "Ver las órdenes del activo" })
      .click();
    await says("Inspección reprobada.");
    await at(`${section}/ordenes?activo=${hoseA.id}`);

    // --- A checklist that changed while it was being answered.
    await open(assetPage(hoseB));
    await button("Inspeccionar").click();
    await answer(/Estado del empaque/, "Cumple");
    await answer(/Presión del acople/, "Cumple");
    await db.checklist.update({
      where: {
        organizationId_categoryId: {
          organizationId: station.id,
          categoryId: hoses.id,
        },
      },
      data: {
        version: 3,
        items: [{ text: "Revisión nueva", critical: false }],
      },
    });
    await button("Registrar inspección").click();
    await alerts(
      "No se registró la inspección: la pauta cambió mientras se completaba. Se cargó la nueva: complete la inspección otra vez.",
    );
    await group(/Revisión nueva/).waitFor();
    await none(group(/Presión del acople/));
    assert.equal((await inspections({ assetId: hoseB.id })).length, 0);
    // The new checklist starts without answers.
    assert.equal(
      await group(/Revisión nueva/)
        .getByRole("radio", { checked: true })
        .count(),
      0,
    );
    await answer(/Revisión nueva/, "Cumple");
    await button("Registrar inspección").click();
    await notice("Se registró la inspección: aprobada.");
    const [again] = await inspections({ assetId: hoseB.id });
    assert.equal(again.results.length, 1);
    assert.equal(again.outcome, "APROBADA");

    // --- A retired asset is not inspected, and the category that lost its
    // checklist is told so.
    await open(assetPage(retired));
    await heading("Manguera de baja");
    await inspectionsRegion().getByText(NO_INSPECTIONS).waitFor();
    await none(button("Inspeccionar"));
    await db.asset.update({
      where: { id: hoseB.id },
      data: { state: "OPERATIVO" },
    });
    await open(assetPage(hoseB));
    await button("Inspeccionar").click();
    await group(/Revisión nueva/).waitFor();
    await db.checklist.delete({
      where: {
        organizationId_categoryId: {
          organizationId: station.id,
          categoryId: hoses.id,
        },
      },
    });
    await answer(/Revisión nueva/, "Cumple");
    await button("Registrar inspección").click();
    // The API refuses it, and the form is read again: with no checklist left
    // it is replaced by the way things are, which says the same.
    await alerts(NO_CHECKLIST);
    await none(button("Registrar inspección"));
    assert.equal((await inspections({ assetId: hoseB.id })).length, 1);

    // --- Who keeps the material keeps the checklists; who only reads sees the
    // inspections and nothing to do about them.
    await signOut();
    await ui.signIn(keeper);
    await ui.inside(station.name);
    await open(section);
    await menu().getByRole("link", { name: "Pautas" }).waitFor();
    await open(assetPage(hoseA));
    await button("Inspeccionar").waitFor();
    await signOut();
    await ui.signIn(reader);
    await ui.inside(station.name);
    await open(section);
    await none(menu().getByRole("link", { name: "Pautas" }));
    await open(checklists);
    await says("Su rol no permite hacer cambios en las mantenciones.");
    await open(assetPage(hoseA));
    await heading("Manguera A");
    await entry("Reprobada").locator("summary").waitFor();
    await entry("Aprobada").locator("summary").waitFor();
    await none(button("Inspeccionar"));
    // Five were sent, the two that were refused among them; nothing else.
    assert.equal(sent("POST", "inspections"), 5);
    assert.equal(sent("PUT", "checklists"), 2);

    await ui.keepsNothing();
    assert.deepEqual(web.problems, []);
    console.log("PASS the checklists and inspections in Chromium");
    process.exitCode = 0;
  } finally {
    await web?.close();
    await db.$disconnect();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
