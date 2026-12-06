if (process.env.FIREGUARD_TEST_ISOLATED !== "1") {
  throw new Error("An explicitly isolated test database is required");
}
// Fail unless the last line is reached: an event loop that empties early would
// otherwise exit as a success.
process.exitCode = 1;
// The maintenance plans and what is due, end to end: the section and its
// screens, a plan of a category and a plan of one asset, what is overdue and
// what is not, archiving, and what each role is offered, in the real API, the
// real Vite dev server and Chromium.
const console = require("node:console");
const assert = require("node:assert/strict");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const { accounts, onPage, startWeb } = require("./web-harness.cjs");
const root = process.env.RUNTIME_DIR;
const { createDatabaseClient } = require(path.join(root, "common/database.js"));
const { seedStartingCategories } = require(
  path.join(root, "modules/inventario/aplicacion/starting-categories.js"),
);
const { issueQrToken } = require(
  path.join(root, "modules/inventario/dominio/qr-token.js"),
);

const NOTHING_DUE =
  "No hay mantenciones vencidas ni por vencer. Se calculan a partir de los planes activos.";
const NO_PLANS = "Todavía no hay planes de mantención.";
const SAVED = "Plan guardado.";
const UNCHANGED = "No había cambios que guardar.";
const RETIRED = "Este activo está dado de baja y ya no tiene mantención.";
// A day that is always past, and one that never is.
const LONG_AGO = "2020-01-15";
const FAR_AHEAD = "2099-01-01";

(async () => {
  const db = createDatabaseClient(process.env.DATABASE_URL);
  let web;
  try {
    const person = await accounts(db);
    const admin = await person([["Cuartel (mantención)", "Administrador"]]);
    const [station] = admin.organizations;
    const [elsewhere] = (
      await person([["Otro cuartel (mantención)", "Administrador"]])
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
    const store = await db.place.create({
      data: {
        organizationId: station.id,
        name: "Bodega",
        nameKey: "bodega",
      },
    });
    const stored = (
      code,
      name,
      categoryId,
      data,
      organizationId = station.id,
    ) =>
      db.asset.create({
        data: {
          organizationId,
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
    await stored("H-2", "Manguera B", hoses.id);
    const retired = await stored("H-3", "Manguera de baja", hoses.id, {
      state: "DE_BAJA",
      decommissionedOn: new Date("2026-01-02T00:00:00Z"),
      decommissionReason: "Baja del probe",
    });
    await stored("C-1", "Casco de rescate", helmets.id);
    // What belongs to another organization is never found from this one.
    const alien = await category("Manguera", elsewhere.id);
    const foreignPlan = await db.maintenancePlan.create({
      data: {
        organizationId: elsewhere.id,
        name: "Plan ajeno",
        categoryId: alien.id,
        intervalMonths: 6,
        firstDate: new Date(`${LONG_AGO}T00:00:00Z`),
      },
    });

    web = await startWeb(db);
    const { origin, asked, quiet, newPage } = web;
    const page = await newPage();
    const ui = onPage(() => page, origin);
    const { heading, alerts, says, label, button, link, at, fits } = ui;
    const home = `/organizaciones/${station.id}`;
    const section = `${home}/mantenciones`;
    const plans = `${section}/planes`;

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
    const sent = (verb, what) =>
      asked.filter((line) =>
        line.startsWith(`${verb} /api/v1/organizations/${station.id}/${what}`),
      ).length;
    const choose = (name, option) =>
      label(name).selectOption({ label: option });
    const chosen = (name) =>
      label(name).evaluate((select) => select.selectedOptions[0].label);
    const open = async (route) => {
      await page.goto(`${origin}${route}`);
      await quiet();
    };
    const signOut = async () => {
      await button("Cerrar sesión").click();
      await at("/ingresar");
    };
    const plansOf = (organizationId = station.id) =>
      db.maintenancePlan.findMany({
        where: { organizationId },
        orderBy: { name: "asc" },
      });
    /** One section of the list of what is due, by its heading. */
    const dueSection = (title) =>
      page.getByRole("region", { name: title, exact: true });
    const row = (name) => page.getByRole("listitem").filter({ hasText: name });

    // --- The section, empty: reached from the inventory, nothing planned.
    await page.goto(`${origin}${home}`);
    await at("/ingresar");
    await ui.signIn(admin);
    await ui.inside(station.name);
    await link("Mantenciones").click();
    await at(section);
    await heading("Mantenciones pendientes");
    await says(NOTHING_DUE);
    assert.equal(await link("Pendientes").getAttribute("aria-current"), "page");
    await fits();
    await link("Planes").click();
    await at(plans);
    await heading("Planes de mantención");
    await says(NO_PLANS);
    assert.equal(await link("Planes").getAttribute("aria-current"), "page");
    await fits();

    // --- A new plan: what is wrong is said before anything is sent, and the
    // first field at fault has the focus.
    await link("Nuevo plan").click();
    await heading("Nuevo plan");
    await at(`${plans}/nuevo`);
    await label("Categoría").waitFor();
    await fits();
    await button("Guardar").click();
    await says("Escriba el nombre.");
    await says("Elija una categoría.");
    await says("Escriba un número entero de 1 a 1200.");
    await says("Escriba la fecha en que vence por primera vez.");
    await alerts("No se guardó. Revise los campos marcados.");
    await takesFocus(label("Nombre"));
    assert.equal(sent("POST", "maintenance/plans"), 0);
    // The most a plan repeats is checked before sending, as the API takes it.
    await label("Nombre").fill("Prueba hidrostática");
    await choose("Categoría", "Manguera");
    await label("Se repite cada").fill("1201");
    await label("Primera fecha").fill(LONG_AGO);
    await button("Guardar").click();
    await says("Escriba un número entero de 1 a 1200.");
    await takesFocus(label("Se repite cada"));
    assert.equal(sent("POST", "maintenance/plans"), 0);
    await label("Se repite cada").fill("5");
    await button("Guardar").click();
    await at(plans);
    await notice(SAVED);
    assert.equal(sent("POST", "maintenance/plans"), 1);
    await says("1 plan");
    await row("Prueba hidrostática").getByText("Categoría: Manguera").waitFor();
    await row("Prueba hidrostática")
      .getByText("Cada 5 meses. Primera fecha: 15-01-2020.")
      .waitFor();
    assert.deepEqual(
      (await plansOf()).map(
        ({
          name,
          categoryId,
          assetId,
          intervalMonths,
          intervalDays,
          active,
        }) => [name, categoryId, assetId, intervalMonths, intervalDays, active],
      ),
      [["Prueba hidrostática", hoses.id, null, 5, null, true]],
    );

    // --- What is due: the assets of the category that are not retired, overdue
    // since the plan's first day because nothing was ever done.
    await link("Pendientes").click();
    await at(section);
    await dueSection("Vencidas").getByText("2 pendientes").waitFor();
    await dueSection("Por vencer").getByText("Ninguna.").waitFor();
    for (const [code, name] of [
      ["H-1", "Manguera A"],
      ["H-2", "Manguera B"],
    ]) {
      const item = row(`${code} — ${name}`);
      await item.getByText("Vencida desde el 15-01-2020.").waitFor();
      await item.getByText("Nunca se hizo.").waitFor();
      await item.getByText("Prueba hidrostática").waitFor();
    }
    // Not the retired one, and not what another category holds.
    await none(
      page.getByText("H-3 — Manguera de baja"),
      page.getByText("C-1 — Casco de rescate"),
    );
    await link("H-1 — Manguera A").click();
    await at(`${home}/activos/${hoseA.id}`);
    await heading("Manguera A");

    // --- A plan of one asset comes from its address and names it.
    await open(`${plans}/nuevo?activo=${hoseA.id}`);
    await heading("Nuevo plan");
    await says("H-1 — Manguera A");
    await none(label("Categoría"));
    await label("Nombre").fill("Revisión de la manguera A");
    await label("Se repite cada").fill("30");
    await choose("En", "Días");
    await label("Primera fecha").fill(FAR_AHEAD);
    await button("Guardar").click();
    await at(plans);
    await notice(SAVED);
    assert.equal(sent("POST", "maintenance/plans"), 2);
    await says("2 planes");
    await row("Revisión de la manguera A")
      .getByRole("link", { name: "H-1 — Manguera A" })
      .waitFor();
    await row("Revisión de la manguera A")
      .getByText("Cada 30 días. Primera fecha: 01-01-2099.")
      .waitFor();
    const [, ofAsset] = await plansOf();
    assert.deepEqual(
      [ofAsset.assetId, ofAsset.categoryId, ofAsset.intervalDays],
      [hoseA.id, null, 30],
    );
    await link("Pendientes").click();
    await at(section);
    await dueSection("Vencidas").getByText("2 pendientes").waitFor();
    await dueSection("Por vencer").getByText("1 pendiente").waitFor();
    await dueSection("Por vencer").getByText("Vence el 01-01-2099.").waitFor();
    await dueSection("Por vencer")
      .getByText("Revisión de la manguera A")
      .waitFor();

    // --- An asset that cannot have one, or that is not there, says so.
    await open(`${plans}/nuevo?activo=${retired.id}`);
    await heading("Nuevo plan");
    await alerts(RETIRED);
    await none(button("Guardar"));
    for (const asset of [randomUUID(), "no-es-un-activo"]) {
      await open(`${plans}/nuevo?activo=${asset}`);
      await heading("Activo no encontrado");
      await says("No se encontró el activo.");
    }

    // --- An edit sends what changed, and says so when nothing did.
    await open(plans);
    await link("Editar Prueba hidrostática").click();
    await heading("Editar plan");
    await says("Categoría: Manguera");
    await none(label("Categoría"));
    assert.equal(await label("Se repite cada").inputValue(), "5");
    assert.equal(await chosen("En"), "Meses");
    assert.equal(await label("Plan activo").isChecked(), true);
    await button("Guardar").click();
    await at(plans);
    await notice(UNCHANGED);
    assert.equal(sent("PATCH", "maintenance/plans"), 0);
    await link("Editar Prueba hidrostática").click();
    await label("Se repite cada").fill("90");
    await choose("En", "Días");
    await button("Guardar").click();
    await at(plans);
    await notice(SAVED);
    assert.equal(sent("PATCH", "maintenance/plans"), 1);
    await row("Prueba hidrostática")
      .getByText("Cada 90 días. Primera fecha: 15-01-2020.")
      .waitFor();
    const [edited] = await plansOf();
    assert.deepEqual([edited.intervalMonths, edited.intervalDays], [null, 90]);

    // --- Archived, a plan stops falling due, and can be taken up again.
    await link("Editar Prueba hidrostática").click();
    await label("Plan activo").uncheck();
    await button("Guardar").click();
    await at(plans);
    await notice(SAVED);
    await row("Prueba hidrostática").getByText("Archivado").waitFor();
    assert.equal((await plansOf())[0].active, false);
    await link("Pendientes").click();
    await at(section);
    await dueSection("Vencidas").getByText("Ninguna.").waitFor();
    await dueSection("Por vencer").getByText("1 pendiente").waitFor();
    await open(plans);
    await link("Editar Prueba hidrostática").click();
    await label("Plan activo").check();
    await button("Guardar").click();
    await at(plans);
    await notice(SAVED);
    // The list is read again after the save, so it goes away, not at once.
    await row("Prueba hidrostática")
      .getByText("Archivado")
      .waitFor({ state: "detached" });
    assert.equal((await plansOf())[0].active, true);

    // --- What another organization has is not found from this one.
    await open(`${plans}/${foreignPlan.id}/editar`);
    await heading("Plan no encontrado");
    await says("No se encontró el plan.");
    await open(`${plans}/${randomUUID()}/editar`);
    await heading("Plan no encontrado");
    await none(page.getByText("Plan ajeno"));
    assert.equal((await plansOf(elsewhere.id)).length, 1);

    // --- Whoever keeps the material manages maintenance too.
    await signOut();
    await ui.signIn(keeper);
    await ui.inside(station.name);
    await open(plans);
    await link("Nuevo plan").waitFor();
    await link("Editar Prueba hidrostática").waitFor();

    // --- The operator and who only reads see the plans and what is due, and
    // nothing to change.
    for (const who of [operator, reader]) {
      await signOut();
      await ui.signIn(who);
      await ui.inside(station.name);
      await link("Mantenciones").click();
      await at(section);
      await dueSection("Por vencer").getByText("1 pendiente").waitFor();
      await link("Planes").click();
      await at(plans);
      await says("2 planes");
      await none(link("Nuevo plan"), link(/^Editar /));
      await open(`${plans}/nuevo`);
      await heading("Sin permiso");
      await none(label("Nombre"));
      await open(`${plans}/${ofAsset.id}/editar`);
      await heading("Sin permiso");
    }
    assert.equal((await plansOf()).length, 2);

    await ui.keepsNothing();
    assert.deepEqual(web.problems, []);
    console.log("PASS the maintenance plans and what is due in Chromium");
    process.exitCode = 0;
  } finally {
    await web?.close();
    await db.$disconnect();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
