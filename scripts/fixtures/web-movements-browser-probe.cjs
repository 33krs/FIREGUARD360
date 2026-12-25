if (process.env.FIREGUARD_TEST_ISOLATED !== "1") {
  throw new Error("An explicitly isolated test database is required");
}
// Fail unless the last line is reached: an event loop that empties early would
// otherwise exit as a success.
process.exitCode = 1;
// The movements of an asset, end to end: who holds it and its history, what
// each role is offered, assigning, returning and moving it (a cart with its
// contents too), a retry that is recorded once, what the API refuses, what a
// person holds, and the edit of an asset, which no longer moves it. The real
// API, the real Vite dev server and Chromium.
const console = require("node:console");
const assert = require("node:assert/strict");
const path = require("node:path");
const fs = require("node:fs");
const { randomUUID } = require("node:crypto");
const { Buffer } = require("node:buffer");
const { URL } = require("node:url");
const { accounts, onPage, startWeb } = require("./web-harness.cjs");
const { readSheet } = require("./pdf-labels.cjs");
const root = process.env.RUNTIME_DIR;
const { createDatabaseClient } = require(path.join(root, "common/database.js"));
const { seedStartingCategories } = require(
  path.join(root, "modules/inventario/aplicacion/starting-categories.js"),
);
const { issueQrToken } = require(
  path.join(root, "modules/inventario/dominio/qr-token.js"),
);

const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const NOBODY = "No está asignado a nadie.";
const NO_HISTORY = "Todavía no hay movimientos.";
const ASSIGNED = "Se registró la asignación.";
const RETURNED = "Se registró la devolución.";
const MOVED = "Se registró el traslado.";
const MARKED = "No se registró el movimiento. Revise los campos marcados.";
const EDIT_HINT =
  "Para cambiarlo de lugar, use Trasladar en la ficha del activo.";

/** A day as the browser's clock writes it, `YYYY-MM-DD`. */
const dayOf = (date) =>
  [
    String(date.getFullYear()).padStart(4, "0"),
    String(date.getMonth() + 1).padStart(2, "0"),
    String(date.getDate()).padStart(2, "0"),
  ].join("-");
/** Turned around, as the screens show a day. */
const shown = (day) => day.split("-").reverse().join("-");

(async () => {
  const db = createDatabaseClient(process.env.DATABASE_URL);
  let web;
  try {
    const person = await accounts(db);
    const keeper = await person([
      ["Cuartel (movimientos)", "EncargadoMaterial"],
    ]);
    const [station] = keeper.organizations;
    const member = async (role) => {
      const account = await person([]);
      await db.user.create({
        data: { organizationId: station.id, accountId: account.id, role },
      });
      return account;
    };
    // Records movements, but does not edit; and only reads.
    const operator = await member("Operador");
    const reader = await member("Consulta");
    const roleIs = (account, role) =>
      db.user.updateMany({
        where: { organizationId: station.id, accountId: account.id },
        data: { role },
      });

    await seedStartingCategories(db, station.id);
    const category = (name) =>
      db.category.findFirstOrThrow({
        where: { organizationId: station.id, name },
      });
    const mayor = await category("Carro bomba");
    const hoses = await category("Manguera");
    const nozzles = await category("Pitón");
    const helmets = await category("Casco");
    const keyOf = (name) =>
      name.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "");
    const place = (name) =>
      db.place.create({
        data: { organizationId: station.id, name, nameKey: keyOf(name) },
      });
    const store = await place("Bodega");
    const bay = await place("Sala de máquinas");
    const human = (name, rut, active = true) =>
      db.person.create({
        data: {
          organizationId: station.id,
          name,
          nameKey: keyOf(name),
          rut,
          active,
        },
      });
    const ana = await human("Ana Pérez", "12345678-5");
    const beto = await human("Beto Soto", "11111111-1");
    await human("Carla Díaz", "22222222-2", false);
    const stored = (code, name, categoryId, data) =>
      db.asset.create({
        data: {
          organizationId: station.id,
          categoryId,
          code,
          codeKey: code.toLowerCase(),
          name,
          state: "OPERATIVO",
          qrToken: issueQrToken(),
          ...data,
        },
      });
    const hose = await stored("M-1", "Manguera de 45 mm", hoses.id, {
      placeId: store.id,
    });
    const cart = await stored("B-1", "Carro de rescate", mayor.id, {
      placeId: bay.id,
    });
    const nozzle = await stored("P-1", "Pitón de 52 mm", nozzles.id, {
      containerId: cart.id,
    });
    const helmet = await stored("C-1", "Casco de rescate", helmets.id, {
      placeId: store.id,
      state: "EN_MANTENCION",
    });
    const retired = await stored("R-1", "Casco dado de baja", helmets.id, {
      placeId: store.id,
      state: "DE_BAJA",
      decommissionedOn: new Date("2026-01-01T00:00:00.000Z"),
      decommissionReason: "Retirado por antigüedad",
    });
    const row = (asset) =>
      db.asset.findUniqueOrThrow({ where: { id: asset.id } });
    const where = async (asset) => {
      const { placeId, containerId } = await row(asset);
      return { placeId, containerId };
    };
    const movementsOf = (asset) =>
      db.movement.findMany({
        where: { assetId: asset.id },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      });
    const holderOf = async (asset) =>
      (
        await db.assignment.findFirst({
          where: { assetId: asset.id, closedById: null },
        })
      )?.personId ?? null;

    web = await startWeb(db);
    const { origin, quiet, newPage } = web;
    const page = await newPage();
    const ui = onPage(() => page, origin);
    const { alerts, says, label, button, link, at, fits } = ui;
    const home = `/organizaciones/${station.id}`;
    const routeOf = (asset) => `${home}/activos/${asset.id}`;
    const today = dayOf(new Date());
    const later = dayOf(new Date(Date.now() + 5 * 86_400_000));

    // What is sent to change the inventory: the method, where and what. The
    // operation of a movement is the browser's own, so what is checked is that
    // it is one, and `operations` keeps them to compare.
    const sent = [];
    const operations = [];
    page.on("request", (request) => {
      if (request.method() === "GET") return;
      const { pathname } = new URL(request.url());
      if (!pathname.includes("/assets")) return;
      const body = request.postDataJSON() ?? undefined;
      if (body && "operationId" in body) {
        operations.push(body.operationId);
        body.operationId = UUID.test(body.operationId)
          ? "<operation>"
          : body.operationId;
      }
      sent.push({
        route: `${request.method()} ${pathname.split("/assets")[1] || "/"}`,
        body,
      });
    });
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
    const heading3 = (name) =>
      page.getByRole("heading", { level: 3, name, exact: true });
    const section = () =>
      page.getByRole("region", { name: "Movimientos", exact: true });
    const control = (name) => section().getByRole("button", { name });
    const radio = (name) => page.getByRole("radio", { name, exact: true });
    const choose = (name, option) =>
      label(name).selectOption({ label: option });
    const options = (name) => label(name).locator("option").allTextContents();
    const open = async (asset) => {
      await page.goto(`${origin}${routeOf(asset)}`);
      await ui.heading(asset.name);
      // The section is there once the movements were read.
      await section().getByRole("heading", { name: "Historial" }).waitFor();
      await quiet();
    };
    /** What the section offers to do, in the order shown. */
    const offered = async () =>
      (
        await section()
          .getByRole("button")
          .evaluateAll((buttons) => buttons.map((button) => button.textContent))
      ).filter((name) => ["Asignar", "Devolver", "Trasladar"].includes(name));
    const details = () =>
      page
        .locator("main dl > div")
        .evaluateAll((pairs) =>
          Object.fromEntries(
            pairs.map((pair) => [
              pair.querySelector("dt").innerText,
              pair.querySelector("dd").innerText,
            ]),
          ),
        );
    /** The history, newest first, without the moment each was recorded. */
    const history = async () =>
      (
        await page
          .getByRole("list", { name: "Historial de movimientos" })
          .getByRole("listitem")
          .evaluateAll((items) =>
            items.map((item) => item.innerText.replace(/\s+/g, " ")),
          )
      ).map((text) => text.replace(/\d{2}-\d{2}-\d{4} \d{2}:\d{2}/, "<when>"));
    const signInAs = async (account) => {
      await page.goto(`${origin}${home}`);
      await at("/ingresar");
      await ui.signIn(account);
      await ui.inside(station.name);
      await quiet();
    };
    const signOut = async () => {
      await button("Cerrar sesión").click();
      await at("/ingresar");
    };
    const assign = async (who, fields = {}) => {
      await control("Asignar").click();
      await heading3("Asignar este activo").waitFor();
      await choose("Persona", who);
      if (fields.dueOn) await label("Fecha de devolución").fill(fields.dueOn);
      if (fields.note) await label("Nota").fill(fields.note);
    };
    const submit = (name) => button(name).click();

    // --- Someone who only reads sees who holds an asset and its history, and
    // is offered nothing to do.
    await signInAs(reader);
    await open(hose);
    await says(NOBODY);
    await says(NO_HISTORY);
    assert.deepEqual(await offered(), []);
    await none(link("Editar"), control("Asignar"), control("Trasladar"));
    await fits();
    await page.goto(`${origin}${home}/personas`);
    await ui.heading("Personas");
    await link("Ana Pérez").click();
    await ui.heading("Ana Pérez");
    await says("No tiene material asignado.");
    await none(link("Editar"));
    assert.equal(
      await page
        .locator("main dl dd")
        .allInnerTexts()
        .then((all) => all[0]),
      "12.345.678-5",
    );
    await fits();
    // A person that is not there is not made up.
    await page.goto(`${origin}${home}/personas/${helmet.id}`);
    await ui.heading("Persona no encontrada");
    await signOut();

    // --- An operator records movements, but does not edit; and what applies to
    // each asset is what is offered.
    await signInAs(operator);
    await open(hose);
    assert.deepEqual(await offered(), ["Asignar", "Trasladar"]);
    await none(link("Editar"), button("Dar de baja"));
    // A cart is moved, never assigned.
    await open(cart);
    assert.deepEqual(await offered(), ["Trasladar"]);
    // One in maintenance is moved, not assigned.
    await open(helmet);
    assert.deepEqual(await offered(), ["Trasladar"]);
    // One given a baja has its history and nothing to do.
    await open(retired);
    await says(NOBODY);
    assert.deepEqual(await offered(), []);

    // --- Assigning: only the active people are offered, what is wrong is said
    // before anything is sent, and the first field at fault has the focus.
    await open(hose);
    sent.length = 0;
    await control("Asignar").click();
    await heading3("Asignar este activo").waitFor();
    assert.deepEqual(await options("Persona"), [
      "Elija una persona",
      "Ana Pérez (12.345.678-5)",
      "Beto Soto (11.111.111-1)",
    ]);
    await takesFocus(label("Persona"));
    await fits();
    await submit("Registrar asignación");
    await says("Elija una persona.");
    await alerts(MARKED);
    await takesFocus(label("Persona"));
    assert.equal(await label("Persona").getAttribute("aria-invalid"), "true");
    await choose("Persona", "Ana Pérez (12.345.678-5)");
    await label("Fecha de devolución").fill("2020-01-01");
    await submit("Registrar asignación");
    await says("La fecha no puede ser anterior a hoy.");
    await takesFocus(label("Fecha de devolución"));
    await label("Fecha de devolución").fill(later);
    await label("Nota").fill("x".repeat(501));
    await submit("Registrar asignación");
    await says("Use hasta 500 caracteres.");
    await takesFocus(label("Nota"));
    assert.deepEqual(sent, []);
    // Cancelling gives the keyboard back to what opened the form.
    await button("Cancelar").click();
    await takesFocus(control("Asignar"));
    assert.deepEqual(await movementsOf(hose), []);

    // What the API refuses is told, and what was typed stays: the person was
    // made inactive after the form had offered them.
    await assign("Beto Soto (11.111.111-1)", { note: "Para el simulacro" });
    await db.person.update({ where: { id: beto.id }, data: { active: false } });
    await submit("Registrar asignación");
    await alerts(
      "No se registró la asignación: esa persona está inactiva y no recibe material nuevo.",
    );
    assert.equal(await label("Nota").inputValue(), "Para el simulacro");
    assert.deepEqual(await movementsOf(hose), []);
    await db.person.update({ where: { id: beto.id }, data: { active: true } });
    await button("Cancelar").click();

    // The assignment: with the day it is due and a note.
    sent.length = 0;
    await assign("Ana Pérez (12.345.678-5)", {
      dueOn: later,
      note: "  Para el simulacro  ",
    });
    await submit("Registrar asignación");
    await says(ASSIGNED);
    assert.deepEqual(sent, [
      {
        route: `POST /${hose.id}/movements`,
        body: {
          operationId: "<operation>",
          kind: "assignment",
          personId: ana.id,
          dueOn: later,
          note: "Para el simulacro",
        },
      },
    ]);
    // What follows is read again: it is held, and only a return is offered.
    await says(
      `Asignado a Ana Pérez desde el ${shown(today)}. Debe volver el ${shown(later)}.`,
    );
    assert.deepEqual(await offered(), ["Devolver"]);
    assert.deepEqual(await history(), [
      `Asignación <when> A Ana Pérez. Devolución comprometida: ${shown(later)}. Para el simulacro`,
    ]);
    assert.equal(await holderOf(hose), ana.id);
    // It keeps where it was, and says so.
    assert.deepEqual(await where(hose), {
      placeId: store.id,
      containerId: null,
    });
    assert.equal((await details())["Lugar"], "Bodega");
    await fits();
    // An asset that is assigned cannot be moved nor given a baja until it
    // returns; the edit is still the edit.
    await none(control("Trasladar"), control("Asignar"));
    await quiet();

    // --- What a person holds is on their page, with a link to each asset.
    await page.goto(`${origin}${home}/personas`);
    await ui.heading("Personas");
    await link("Ana Pérez").click();
    await ui.heading("Ana Pérez");
    await says("Material asignado");
    await link("M-1").waitFor();
    await says(`Desde el ${shown(today)}. Debe volver el ${shown(later)}.`);
    await fits();
    // Who does not manage the inventory is offered no sheet.
    await none(button("Hoja de cargo (PDF)"));
    // Nor the history of an asset.
    await open(hose);
    await none(button("Historial completo (PDF)"));
    await page.goBack();
    await ui.heading("Ana Pérez");
    // Who does saves it from the person's page, to be signed.
    await roleIs(operator, "EncargadoMaterial");
    await page.reload();
    await ui.heading("Ana Pérez");
    await button("Hoja de cargo (PDF)").click();
    await says("La hoja de cargo está lista.");
    const [saved] = await Promise.all([
      page.waitForEvent("download"),
      link("Descargar hoja-de-cargo.pdf").click(),
    ]);
    assert.equal(saved.suggestedFilename(), "hoja-de-cargo.pdf");
    const printed = readSheet(Buffer.from(fs.readFileSync(await saved.path())))
      .flatMap(({ texts }) => texts.map(({ text }) => text))
      .join("");
    assert.ok(printed.includes("M-1"), printed);
    await fits();
    // A sheet made before what it says changed elsewhere is not offered.
    const rename = (name) =>
      db.asset.update({ where: { id: hose.id }, data: { name } });
    await rename("Renombrada");
    await ui.comeBack();
    await page.getByText("Renombrada").waitFor();
    await none(link("Descargar hoja-de-cargo.pdf"));
    await rename(hose.name);
    // The history of an asset is saved from its page.
    await open(hose);
    await button("Historial completo (PDF)").click();
    await says("El historial está listo.");
    const [recorded] = await Promise.all([
      page.waitForEvent("download"),
      link("Descargar historial-del-activo.pdf").click(),
    ]);
    assert.equal(recorded.suggestedFilename(), "historial-del-activo.pdf");
    const told = readSheet(Buffer.from(fs.readFileSync(await recorded.path())))
      .flatMap(({ texts }) => texts.map(({ text }) => text))
      .join("")
      .replace(/\s/g, "");
    for (const part of [hose.name, "Asignación", "AAnaPérez.", "Parael"])
      assert.ok(told.includes(part.replace(/\s/g, "")), `${part} in ${told}`);
    await fits();
    // One made before anything it tells changed is not offered, even what this
    // page does not show: a cancelled order is listed on another one.
    await db.workOrder.create({
      data: {
        organizationId: station.id,
        assetId: hose.id,
        kind: "CORRECTIVA",
        reason: "Repetida",
        status: "ANULADA",
        closedAt: new Date(),
        closedByAccountId: randomUUID(),
      },
    });
    await ui.comeBack();
    await link("Descargar historial-del-activo.pdf").waitFor({
      state: "detached",
    });
    // What changes nothing it tells leaves the made file there: a person who
    // had no part in it, and reading further back in the inspections.
    await db.inspection.createMany({
      data: Array.from({ length: 51 }, () => ({
        organizationId: station.id,
        operationId: randomUUID(),
        assetId: hose.id,
        inspectorAccountId: randomUUID(),
        inspectorRole: "Operador",
        outcome: "APROBADA",
        results: [
          { text: "Presión", critical: false, answer: "CUMPLE", note: null },
        ],
      })),
    });
    await page.reload();
    await ui.heading(hose.name);
    await button("Historial completo (PDF)").click();
    await says("El historial está listo.");
    await db.person.create({
      data: {
        organizationId: station.id,
        name: "Persona Ajena",
        nameKey: randomUUID(),
        rut: "33333333-3",
      },
    });
    await ui.comeBack();
    await quiet();
    await button("Cargar más").click();
    await quiet();
    assert.equal(
      await link("Descargar historial-del-activo.pdf").count(),
      1,
      "the made history was taken away",
    );
    await page.goBack();
    await ui.heading("Ana Pérez");
    await roleIs(operator, "Operador");
    await page.reload();
    await ui.heading("Ana Pérez");
    await link("M-1").click();
    await ui.heading(hose.name);
    await page.goBack();
    await ui.heading("Ana Pérez");
    await link("Volver a Personas").click();
    await link("Beto Soto").click();
    await ui.heading("Beto Soto");
    await says("No tiene material asignado.");
    await none(button("Hoja de cargo (PDF)"));
    // An inactive person says so, and keeps their history.
    await page.goto(`${origin}${home}/personas`);
    await link("Carla Díaz").click();
    await ui.heading("Carla Díaz");
    await says("Inactiva");
    await says("No tiene material asignado.");

    // --- Returning: it goes back where it was kept unless a place is chosen.
    await open(hose);
    sent.length = 0;
    await control("Devolver").click();
    await heading3("Devolver este activo").waitFor();
    assert.equal(await radio("Donde estaba").isChecked(), true);
    await none(label("Lugar"), label("Carro"));
    await takesFocus(radio("Donde estaba"));
    await submit("Registrar devolución");
    await says(RETURNED);
    assert.deepEqual(sent, [
      {
        route: `POST /${hose.id}/movements`,
        body: { operationId: "<operation>", kind: "return" },
      },
    ]);
    await says(NOBODY);
    assert.deepEqual(await offered(), ["Asignar", "Trasladar"]);
    assert.deepEqual(await history(), [
      "Devolución <when> De Ana Pérez. Queda en Bodega.",
      `Asignación <when> A Ana Pérez. Devolución comprometida: ${shown(later)}. Para el simulacro`,
    ]);
    assert.equal(await holderOf(hose), null);
    assert.deepEqual(await where(hose), {
      placeId: store.id,
      containerId: null,
    });
    // Nothing is held now.
    await page.goto(`${origin}${home}/personas`);
    await link("Ana Pérez").click();
    await ui.heading("Ana Pérez");
    await says("No tiene material asignado.");

    // A return that names a place sends it there.
    await open(hose);
    await assign("Beto Soto (11.111.111-1)");
    await submit("Registrar asignación");
    await says(ASSIGNED);
    await says(`Asignado a Beto Soto desde el ${shown(today)}.`);
    await control("Devolver").click();
    await radio("En un lugar").check();
    await submit("Registrar devolución");
    await says("Elija un lugar.");
    await takesFocus(label("Lugar"));
    sent.length = 0;
    await choose("Lugar", "Sala de máquinas");
    await submit("Registrar devolución");
    await says(RETURNED);
    assert.deepEqual(sent, [
      {
        route: `POST /${hose.id}/movements`,
        body: {
          operationId: "<operation>",
          kind: "return",
          placeId: bay.id,
        },
      },
    ]);
    assert.deepEqual(await where(hose), { placeId: bay.id, containerId: null });
    assert.deepEqual((await history()).slice(0, 2), [
      "Devolución <when> De Beto Soto. Queda en Sala de máquinas.",
      "Asignación <when> A Beto Soto.",
    ]);

    // --- Transferring: to a place, with its history; to where it already is,
    // refused.
    await open(hose);
    await control("Trasladar").click();
    await heading3("Trasladar este activo").waitFor();
    assert.equal(await radio("En un lugar").isChecked(), true);
    await takesFocus(radio("En un lugar"));
    await choose("Lugar", "Sala de máquinas");
    await submit("Registrar traslado");
    await alerts("No se registró el traslado: el activo ya está ahí.");
    assert.equal((await movementsOf(hose)).length, 4);
    sent.length = 0;
    await choose("Lugar", "Bodega");
    await label("Nota").fill("Vuelve a la bodega");
    // A double click sends once.
    await button("Registrar traslado").dblclick();
    await says(MOVED);
    assert.equal(sent.length, 1);
    assert.deepEqual(sent[0].body, {
      operationId: "<operation>",
      kind: "transfer",
      placeId: store.id,
      note: "Vuelve a la bodega",
    });
    assert.deepEqual(await where(hose), {
      placeId: store.id,
      containerId: null,
    });
    assert.equal(
      (await history())[0],
      "Traslado <when> De Sala de máquinas a Bodega. Vuelve a la bodega",
    );
    await fits();

    // A cart goes to a place only, and what is inside goes with it.
    await open(cart);
    await control("Trasladar").click();
    await heading3("Trasladar este activo").waitFor();
    await none(radio("Dentro de un carro"), control("Asignar"));
    await takesFocus(label("Lugar"));
    await choose("Lugar", "Bodega");
    await submit("Registrar traslado");
    await says(MOVED);
    assert.deepEqual(await where(cart), {
      placeId: store.id,
      containerId: null,
    });
    assert.deepEqual(await where(nozzle), {
      placeId: null,
      containerId: cart.id,
    });
    await says("1 activo.");
    await open(nozzle);
    assert.equal(
      (await details())["Lugar"],
      "Dentro del carro B-1 (Carro de rescate) · Bodega",
    );
    // What is inside a cart can be moved out of it, and into one.
    await control("Trasladar").click();
    await choose("Lugar", "Sala de máquinas");
    await submit("Registrar traslado");
    await says(MOVED);
    assert.deepEqual(await where(nozzle), {
      placeId: bay.id,
      containerId: null,
    });
    await control("Trasladar").click();
    await radio("Dentro de un carro").check();
    assert.deepEqual((await options("Carro")).sort(), [
      "B-1 · Carro de rescate",
      "Elija un carro",
    ]);
    await choose("Carro", "B-1 · Carro de rescate");
    await submit("Registrar traslado");
    await says(MOVED);
    assert.deepEqual(await where(nozzle), {
      placeId: null,
      containerId: cart.id,
    });
    assert.equal(
      (await history())[0],
      "Traslado <when> De Sala de máquinas a Carro B-1 · Bodega.",
    );

    // --- A retry is recorded once: the answer never comes, the same request is
    // sent again, and the API recognizes it.
    await open(helmet);
    await control("Trasladar").click();
    await choose("Lugar", "Sala de máquinas");
    operations.length = 0;
    sent.length = 0;
    const target = `**/api/v1/organizations/${station.id}/assets/${helmet.id}/movements`;
    let attempts = 0;
    await page.route(target, async (route) => {
      if (route.request().method() !== "POST") return route.fallback();
      attempts += 1;
      if (attempts > 1) return route.fallback();
      // The API records it, and the answer is lost on the way.
      await route.fetch();
      return route.abort("connectionreset");
    });
    await submit("Registrar traslado");
    await alerts(/No se pudo confirmar que se registró el traslado\./);
    await alerts(/no se registrará dos veces/);
    assert.equal((await movementsOf(helmet)).length, 1);
    assert.deepEqual(await where(helmet), {
      placeId: bay.id,
      containerId: null,
    });
    // Nothing was changed: it is sent again, under the same operation.
    await submit("Registrar traslado");
    await says(MOVED);
    assert.equal(operations.length, 2);
    assert.equal(operations[0], operations[1]);
    assert.equal((await movementsOf(helmet)).length, 1);
    assert.equal((await history()).length, 1);
    await page.unroute(target);

    // Another request is another operation: the API would refuse one operation
    // for two. The first is recorded and its answer lost again; the person
    // then changes what was asked.
    await open(hose);
    await assign("Ana Pérez (12.345.678-5)");
    operations.length = 0;
    const assigning = `**/api/v1/organizations/${station.id}/assets/${hose.id}/movements`;
    let tries = 0;
    await page.route(assigning, async (route) => {
      if (route.request().method() !== "POST") return route.fallback();
      tries += 1;
      if (tries > 1) return route.fallback();
      await route.fetch();
      return route.abort("connectionreset");
    });
    await submit("Registrar asignación");
    await alerts(/No se pudo confirmar que se registró la asignación\./);
    await label("Nota").fill("Cambié de idea");
    await submit("Registrar asignación");
    await alerts("No se registró la asignación: el activo ya está asignado.");
    assert.equal(operations.length, 2);
    assert.notEqual(operations[0], operations[1]);
    assert.equal((await movementsOf(hose)).length, 6);
    assert.equal(await holderOf(hose), ana.id);
    await page.unroute(assigning);
    await button("Cancelar").click();
    await says("Asignado a Ana Pérez");

    // --- A role that changed meanwhile is told, and nothing is recorded.
    await control("Devolver").click();
    await roleIs(operator, "Consulta");
    await submit("Registrar devolución");
    await alerts(
      "No se registró la devolución: su cuenta no tiene permiso para registrar movimientos. Puede que su rol haya cambiado; si cree que es un error, inténtelo de nuevo.",
    );
    await alerts("Su rol ya no permite registrar movimientos.");
    assert.equal(await holderOf(hose), ana.id);
    assert.equal(
      await button("Registrar devolución").getAttribute("aria-disabled"),
      "true",
    );
    await roleIs(operator, "Operador");
    await signOut();

    // --- The keeper records too, and edits: the edit no longer moves the asset.
    await signInAs(keeper);
    await open(hose);
    assert.deepEqual(await offered(), ["Devolver"]);
    sent.length = 0;
    await link("Editar").click();
    await ui.heading("Editar activo");
    await label("Código").waitFor();
    await quiet();
    await none(
      label("Lugar"),
      label("Carro"),
      radio("En un lugar"),
      radio("Dentro de un carro"),
    );
    await says(EDIT_HINT);
    await label("Nombre").fill("Manguera de 45 mm (recambio)");
    await button("Guardar").click();
    await says("Activo guardado.");
    assert.deepEqual(sent, [
      {
        route: `PATCH /${hose.id}`,
        body: { name: "Manguera de 45 mm (recambio)" },
      },
    ]);
    // Still held, where it was.
    await says(`Asignado a Ana Pérez desde el ${shown(today)}.`);
    assert.equal(await holderOf(hose), ana.id);
    // The keeper can give it back: the same form, whoever records it.
    await control("Devolver").click();
    await submit("Registrar devolución");
    await says(RETURNED);
    assert.equal(await holderOf(hose), null);
    // A new asset is still given where it is.
    await page.goto(`${origin}${home}/activos/nuevo`);
    await ui.heading("Nuevo activo");
    await quiet();
    await says("Ubicación");
    assert.equal(await radio("En un lugar").isChecked(), true);
    await label("Lugar").waitFor();
    await radio("Dentro de un carro").check();
    await label("Carro").waitFor();

    // Whoever only reads sees all of it, and is offered nothing.
    await signOut();
    await signInAs(reader);
    await open(hose);
    await says(NOBODY);
    assert.equal((await history()).length, (await movementsOf(hose)).length);
    assert.deepEqual(await offered(), []);
    await fits();

    await ui.keepsNothing();
    assert.deepEqual(web.problems, []);
    console.log("PASS movements in Chromium");
    process.exitCode = 0;
  } finally {
    await web?.close();
    await db.$disconnect();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
