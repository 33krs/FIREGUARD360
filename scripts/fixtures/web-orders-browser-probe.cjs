if (process.env.FIREGUARD_TEST_ISOLATED !== "1") {
  throw new Error("An explicitly isolated test database is required");
}
// Fail unless the last line is reached: an event loop that empties early would
// otherwise exit as a success.
process.exitCode = 1;
// The maintenance work orders, end to end: sending an asset to maintenance,
// recording one already done, marking an order done or cancelling it, the
// history and its filters and pages, what happens when the world changed under
// a form, and what each role is offered, in the real API, the real Vite dev
// server and Chromium.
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

const NO_OPEN = "No hay órdenes abiertas.";
const NO_ORDERS = "No tiene órdenes abiertas.";
const NO_MATCH = "No hay órdenes con esos filtros.";
const HOUR = 3_600_000;

/** A calendar day as the date inputs and the API write it. */
const isoDay = (moment) =>
  [
    moment.getFullYear(),
    String(moment.getMonth() + 1).padStart(2, "0"),
    String(moment.getDate()).padStart(2, "0"),
  ].join("-");
/** As the web says it. */
const shown = (day) => day.split("-").reverse().join("-");
// Far enough from today that it is past, or still to come, wherever it is.
const YESTERDAY = isoDay(new Date(Date.now() - 36 * HOUR));
const LATER = isoDay(new Date(Date.now() + 60 * HOUR));

(async () => {
  const db = createDatabaseClient(process.env.DATABASE_URL);
  let web;
  try {
    const person = await accounts(db);
    const admin = await person([["Cuartel (órdenes)", "Administrador"]]);
    const [station] = admin.organizations;
    const [elsewhere] = (
      await person([["Otro cuartel (órdenes)", "Administrador"]])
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
    const placeOf = (organizationId) =>
      db.place.create({
        data: { organizationId, name: "Bodega", nameKey: "bodega" },
      });
    const store = await placeOf(station.id);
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
    const foreign = await db.asset.create({
      data: {
        organizationId: elsewhere.id,
        categoryId: (await category("Manguera", elsewhere.id)).id,
        placeId: (await placeOf(elsewhere.id)).id,
        code: "F-1",
        codeKey: "f-1",
        name: "Manguera ajena",
        state: "OPERATIVO",
        qrToken: issueQrToken(),
      },
    });
    const plan = (name, data) =>
      db.maintenancePlan.create({
        data: {
          organizationId: station.id,
          name,
          firstDate: new Date("2020-01-15T00:00:00Z"),
          ...data,
        },
      });
    const hydro = await plan("Prueba hidrostática", {
      categoryId: hoses.id,
      intervalMonths: 5,
    });
    // Archived, it is not one to choose.
    await plan("Plan archivado", {
      categoryId: hoses.id,
      intervalMonths: 12,
      active: false,
    });
    await plan("Revisión de cascos", {
      categoryId: helmets.id,
      intervalMonths: 6,
    });
    const orders = (where = {}) =>
      db.workOrder.findMany({
        where: { organizationId: station.id, ...where },
        orderBy: { openedAt: "asc" },
      });
    const stateOf = async (asset) =>
      (await db.asset.findUniqueOrThrow({ where: { id: asset.id } })).state;
    const day = (date) => date?.toISOString().slice(0, 10);

    web = await startWeb(db);
    const { origin, asked, quiet, newPage } = web;
    const page = await newPage();
    const ui = onPage(() => page, origin);
    const { heading, alerts, says, label, button, link, at, fits } = ui;
    const home = `/organizaciones/${station.id}`;
    const section = `${home}/mantenciones`;
    const history = `${section}/ordenes`;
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
    /** How many requests of that kind went to the orders. */
    const sent = (verb, suffix = "") =>
      asked.filter((line) =>
        new RegExp(
          `^${verb} /api/v1/organizations/${station.id}/maintenance/orders${suffix}$`,
        ).test(line),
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
    const maintenance = () => region("Mantención");
    const rows = () =>
      page.getByRole("listitem").filter({ hasText: "Abierta el" });

    // --- An asset with nothing open offers to be sent to maintenance.
    await page.goto(`${origin}${home}`);
    await at("/ingresar");
    await ui.signIn(admin);
    await ui.inside(station.name);
    await open(assetPage(hoseA));
    await heading("Manguera A");
    await maintenance().getByText(NO_ORDERS).waitFor();
    await maintenance()
      .getByRole("button", { name: "Enviar a mantención" })
      .waitFor();
    await maintenance()
      .getByRole("button", { name: "Registrar mantención realizada" })
      .waitFor();
    assert.equal(
      await link("Crear un plan para este activo").getAttribute("href"),
      `${home}/mantenciones/planes/nuevo?activo=${hoseA.id}`,
    );
    assert.equal(
      await link("Ver el historial de órdenes").getAttribute("href"),
      `${history}?activo=${hoseA.id}`,
    );
    await fits();

    // --- Sending it: what is wrong is said before anything is sent.
    await maintenance()
      .getByRole("button", { name: "Enviar a mantención" })
      .click();
    await heading("Manguera A");
    await label("Motivo").waitFor();
    await takesFocus(label("Motivo"));
    await maintenance()
      .getByRole("button", { name: "Enviar a mantención" })
      .click();
    await says("Escriba el motivo.");
    await alerts("No se registró la orden. Revise los campos marcados.");
    await takesFocus(label("Motivo"));
    assert.equal(sent("POST"), 0);
    await label("Motivo").fill("a\u0007b");
    await maintenance()
      .getByRole("button", { name: "Enviar a mantención" })
      .click();
    await says("Quite los caracteres que no se pueden guardar.");
    assert.equal(sent("POST"), 0);
    await label("Motivo").fill("Pierde presión en el acople");
    await maintenance()
      .getByRole("button", { name: "Enviar a mantención" })
      .click();
    await notice("Se envió el activo a mantención.");
    assert.equal(sent("POST"), 1);
    const row = maintenance().getByRole("listitem");
    await row.getByText("Correctiva").waitFor();
    await row.getByText("Pierde presión en el acople").waitFor();
    await row.getByText("Abierta", { exact: true }).waitFor();
    await page.locator("dd").filter({ hasText: "En mantención" }).waitFor();
    const [sentOrder] = await orders();
    assert.deepEqual(
      [sentOrder.kind, sentOrder.status, sentOrder.reason, sentOrder.assetId],
      ["CORRECTIVA", "ABIERTA", "Pierde presión en el acople", hoseA.id],
    );
    assert.equal(await stateOf(hoseA), "EN_MANTENCION");

    // --- What is open is in the pending page, with the way to close it.
    await open(section);
    await heading("Mantenciones pendientes");
    const openOrders = region("Órdenes abiertas");
    await openOrders.getByRole("link", { name: "H-1 — Manguera A" }).waitFor();
    await openOrders.getByText("Pierde presión en el acople").waitFor();
    await openOrders.getByRole("button", { name: "Marcar realizada" }).click();
    const today = await label("Fecha en que se hizo").inputValue();
    assert.match(today, /^\d{4}-\d{2}-\d{2}$/);
    await takesFocus(label("Fecha en que se hizo"));
    await label("Fecha en que se hizo").fill(LATER);
    await button("Registrar").click();
    await says("La fecha no puede ser posterior a hoy.");
    await alerts("No se marcó la orden. Revise los campos marcados.");
    await takesFocus(label("Fecha en que se hizo"));
    await label("Fecha en que se hizo").fill("");
    await button("Registrar").click();
    await says("Escriba la fecha en que se hizo.");
    assert.equal(sent("POST", "/[0-9a-f-]+/complete"), 0);
    // Not marking it leaves it as it was, and the keyboard where it was.
    await button("Cancelar").click();
    await takesFocus(
      openOrders.getByRole("button", { name: "Marcar realizada" }),
    );
    await openOrders.getByRole("button", { name: "Marcar realizada" }).click();
    await label("Fecha en que se hizo").fill(YESTERDAY);
    await button("Registrar").click();
    await notice("Se marcó como realizada la orden de H-1.");
    await openOrders.getByText(NO_OPEN).waitFor();
    assert.equal(sent("POST", "/[0-9a-f-]+/complete"), 1);
    const [done] = await orders();
    assert.deepEqual([done.status, day(done.doneOn)], ["REALIZADA", YESTERDAY]);
    // The last open order closed: the asset is back in operation.
    assert.equal(await stateOf(hoseA), "OPERATIVO");

    // --- Cancelling asks first, and is final.
    await open(assetPage(hoseB));
    await heading("Manguera B");
    await maintenance()
      .getByRole("button", { name: "Enviar a mantención" })
      .click();
    await label("Motivo").fill("Cambio de empaque");
    await maintenance()
      .getByRole("button", { name: "Enviar a mantención" })
      .click();
    await notice("Se envió el activo a mantención.");
    await open(history);
    await heading("Órdenes de mantención");
    await says("2 órdenes.");
    const ofB = rows().filter({ hasText: "H-2 — Manguera B" });
    await ofB.getByRole("button", { name: "Anular" }).click();
    await says("¿Anular la orden de H-2?");
    await button("No anular").click();
    await takesFocus(ofB.getByRole("button", { name: "Anular" }));
    assert.equal(sent("POST", "/[0-9a-f-]+/cancel"), 0);
    await ofB.getByRole("button", { name: "Anular" }).click();
    await button("Anular la orden").click();
    await notice("Se anuló la orden de H-2.");
    await ofB.getByText("Anulada", { exact: true }).waitFor();
    await none(ofB.getByRole("button"));
    assert.equal(sent("POST", "/[0-9a-f-]+/cancel"), 1);
    assert.equal((await orders({ assetId: hoseB.id }))[0].status, "ANULADA");
    assert.equal(await stateOf(hoseB), "OPERATIVO");

    // --- A maintenance already done: only a plan that covers the asset.
    await open(assetPage(hoseA));
    await heading("Manguera A");
    await maintenance()
      .getByRole("button", { name: "Registrar mantención realizada" })
      .click();
    await takesFocus(label("Plan"));
    assert.deepEqual(await label("Plan").locator("option").allInnerTexts(), [
      "Elija un plan",
      "Prueba hidrostática",
    ]);
    await button("Registrar").click();
    await says("Elija el plan.");
    await takesFocus(label("Plan"));
    assert.equal(sent("POST"), 2);
    await label("Plan").selectOption({ label: "Prueba hidrostática" });
    await label("Fecha en que se hizo").fill(LATER);
    await button("Registrar").click();
    await says("La fecha no puede ser posterior a hoy.");
    await label("Fecha en que se hizo").fill(YESTERDAY);
    await button("Registrar").click();
    await notice("Se registró la mantención realizada.");
    assert.equal(sent("POST"), 3);
    await maintenance().getByText(NO_ORDERS).waitFor();
    const recorded = (await orders({ kind: "PREVENTIVA" }))[0];
    assert.deepEqual(
      [
        recorded.status,
        recorded.planId,
        day(recorded.doneOn),
        recorded.assetId,
      ],
      ["REALIZADA", hydro.id, YESTERDAY, hoseA.id],
    );
    // Born closed: the asset never entered maintenance.
    assert.equal(await stateOf(hoseA), "OPERATIVO");
    // And the plan's next day moved for that asset alone.
    await open(section);
    const upcoming = region("Por vencer");
    await upcoming.getByText(`Última vez: ${shown(YESTERDAY)}`).waitFor();
    await upcoming.getByText("H-1 — Manguera A").waitFor();
    await region("Vencidas").getByText("H-2 — Manguera B").waitFor();

    // --- The history, newest first, and what the address asks of it.
    await open(history);
    await says("3 órdenes.");
    const texts = await rows().allInnerTexts();
    assert.equal(texts.length, 3);
    assert.match(texts[0], /Preventiva/);
    assert.match(texts[1], /Anulada/);
    assert.match(texts[2], /Pierde presión en el acople/);
    await label("Estado").selectOption({ label: "Anuladas" });
    await at(`${history}?estado=anuladas`);
    await says("1 orden.");
    await label("Estado").selectOption({ label: "Abiertas" });
    await at(`${history}?estado=abiertas`);
    await says(NO_MATCH);
    await label("Estado").selectOption({ label: "Realizadas" });
    await says("2 órdenes.");
    await label("Estado").selectOption({ label: "Todos" });
    await at(history);
    await open(`${history}?activo=${hoseB.id}`);
    await says("1 orden.");
    await says("Solo las órdenes de");
    await link("Ver las de todos los activos").click();
    await at(history);
    await says("3 órdenes.");
    // What cannot be asked is ignored, and what is of another organization
    // is not there.
    await open(`${history}?estado=otra&activo=../due`);
    await says("3 órdenes.");
    await open(`${history}?activo=${foreign.id}`);
    await says(NO_MATCH);
    await says("Solo las órdenes de un activo.");
    await open(assetPage(hoseA));
    await link("Ver el historial de órdenes").click();
    await at(`${history}?activo=${hoseA.id}`);
    await says("2 órdenes.");

    // --- More than a page: the rest is read by what the last one ended with.
    await db.workOrder.createMany({
      data: Array.from({ length: 52 }, (_, number) => ({
        organizationId: station.id,
        assetId: hoseB.id,
        kind: "CORRECTIVA",
        reason: `Antigua ${number}`,
        status: "REALIZADA",
        doneOn: new Date("2021-01-01T00:00:00Z"),
        openedAt: new Date(Date.UTC(2021, 0, 1, 0, number)),
        closedAt: new Date(Date.UTC(2021, 0, 1, 1, number)),
        closedByAccountId: admin.id,
      })),
    });
    await open(history);
    await says("Se muestran 50 órdenes; hay más.");
    await button("Cargar más").click();
    await says("55 órdenes.");
    await none(button("Cargar más"));
    // The rest comes by where the first page ended: none is shown twice. (The
    // requests of the dev server are not counted, as it asks twice on mount.)
    assert.equal(new Set(await rows().allInnerTexts()).size, 55);
    await fits();

    // --- The world changes under a form: an order closed by someone else.
    await open(assetPage(hoseB));
    await maintenance()
      .getByRole("button", { name: "Enviar a mantención" })
      .click();
    await label("Motivo").fill("Prueba de conflicto");
    await maintenance()
      .getByRole("button", { name: "Enviar a mantención" })
      .click();
    await notice("Se envió el activo a mantención.");
    await open(section);
    await openOrders.getByText("Prueba de conflicto").waitFor();
    await openOrders.getByRole("button", { name: "Marcar realizada" }).click();
    await label("Fecha en que se hizo").fill(YESTERDAY);
    const conflict = (await orders({ reason: "Prueba de conflicto" }))[0];
    await db.workOrder.update({
      where: { id: conflict.id },
      data: {
        status: "ANULADA",
        closedAt: new Date(),
        closedByAccountId: keeper.id,
      },
    });
    await button("Registrar").click();
    // It leaves the list when this is read again, and the message stays.
    await alerts(
      "No se marcó la orden como realizada: la orden ya estaba cerrada.",
    );
    await openOrders.getByText(NO_OPEN).waitFor();
    assert.equal(sent("POST", "/[0-9a-f-]+/complete"), 2);

    // --- An asset retired, or a plan archived, while the form was open.
    await open(assetPage(hoseA));
    await maintenance()
      .getByRole("button", { name: "Registrar mantención realizada" })
      .click();
    await label("Plan").selectOption({ label: "Prueba hidrostática" });
    await db.maintenancePlan.update({
      where: { id: hydro.id },
      data: { active: false },
    });
    await button("Registrar").click();
    await alerts(
      "No se registró la mantención: el plan está archivado y no admite órdenes.",
    );
    // What was typed is kept, to be sent again once it can be.
    assert.equal(await label("Fecha en que se hizo").inputValue(), today);
    await db.maintenancePlan.update({
      where: { id: hydro.id },
      data: { active: true },
    });
    await open(assetPage(hoseB));
    await maintenance()
      .getByRole("button", { name: "Enviar a mantención" })
      .click();
    await label("Motivo").fill("Ya no sirve");
    await db.asset.update({
      where: { id: hoseB.id },
      data: {
        state: "DE_BAJA",
        decommissionedOn: new Date("2026-01-02T00:00:00Z"),
        decommissionReason: "Baja del probe",
      },
    });
    await maintenance()
      .getByRole("button", { name: "Enviar a mantención" })
      .click();
    await alerts(
      "No se abrió la orden: el activo está dado de baja y ya no tiene mantención.",
    );
    assert.equal(await label("Motivo").inputValue(), "Ya no sirve");
    assert.equal((await orders({ reason: "Ya no sirve" })).length, 0);
    // A retired asset is offered nothing to change.
    for (const asset of [hoseB, retired]) {
      await open(assetPage(asset));
      await maintenance().getByText(NO_ORDERS).waitFor();
      await none(
        button("Enviar a mantención"),
        button("Registrar mantención realizada"),
        link("Crear un plan para este activo"),
      );
    }

    // --- Who keeps the material manages orders too; the operator and who only
    // reads see them, and nothing to change.
    await db.workOrder.create({
      data: {
        organizationId: station.id,
        assetId: helmet.id,
        kind: "CORRECTIVA",
        reason: "Visor rayado",
      },
    });
    await db.asset.update({
      where: { id: helmet.id },
      data: { state: "EN_MANTENCION" },
    });
    await signOut();
    await ui.signIn(keeper);
    await ui.inside(station.name);
    await open(section);
    await openOrders.getByText("Visor rayado").waitFor();
    await openOrders
      .getByRole("button", { name: "Marcar realizada" })
      .waitFor();
    await openOrders.getByRole("button", { name: "Anular" }).waitFor();
    await open(assetPage(helmet));
    await button("Enviar a mantención").waitFor();
    for (const who of [operator, reader]) {
      await signOut();
      await ui.signIn(who);
      await ui.inside(station.name);
      await open(section);
      await openOrders.getByText("Visor rayado").waitFor();
      await none(button("Marcar realizada"), button("Anular"));
      await open(history);
      await says("Visor rayado");
      await none(button("Marcar realizada"), button("Anular"));
      await open(assetPage(helmet));
      await maintenance().getByText("Visor rayado").waitFor();
      await none(
        button("Enviar a mantención"),
        button("Registrar mantención realizada"),
        link("Crear un plan para este activo"),
      );
      await link("Ver el historial de órdenes").waitFor();
    }

    await ui.keepsNothing();
    assert.deepEqual(web.problems, []);
    console.log("PASS the maintenance work orders in Chromium");
    process.exitCode = 0;
  } finally {
    await web?.close();
    await db.$disconnect();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
