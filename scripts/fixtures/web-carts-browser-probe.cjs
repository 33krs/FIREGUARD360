if (process.env.FIREGUARD_TEST_ISOLATED !== "1") {
  throw new Error("An explicitly isolated test database is required");
}
// Fail unless the last line is reached: an event loop that empties early would
// otherwise exit as a success.
process.exitCode = 1;
// Carts, end to end: what is inside one is listed with its cart and place, the
// form puts a new asset in a place or inside a cart and a transfer moves one
// that exists, the page of a cart lists its contents, and what the API refuses
// about carts is told apart. The real API, the real Vite dev server and
// Chromium.
const console = require("node:console");
const assert = require("node:assert/strict");
const path = require("node:path");
const { URL } = require("node:url");
const { accounts, onPage, startWeb } = require("./web-harness.cjs");
const root = process.env.RUNTIME_DIR;
const { createDatabaseClient } = require(path.join(root, "common/database.js"));
const { seedStartingCategories } = require(
  path.join(root, "modules/inventario/aplicacion/starting-categories.js"),
);
const { issueQrToken } = require(
  path.join(root, "modules/inventario/dominio/qr-token.js"),
);

const SAVED = "Activo guardado.";
const CHECK = "No se guardó. Revise los campos marcados.";
const RECORDED = "Se registró la baja del activo.";
const WITH_CONTENTS =
  "el carro tiene contenido. Saque primero lo que hay dentro.";
const NOT_STORED = "Todavía no hay activos dentro.";
const MOVED = "Se registró el traslado.";
const MARKED = "No se registró el movimiento. Revise los campos marcados.";
const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

(async () => {
  const db = createDatabaseClient(process.env.DATABASE_URL);
  let web;
  try {
    const person = await accounts(db);
    const keeper = await person([["Cuartel (carros)", "EncargadoMaterial"]]);
    const [station] = keeper.organizations;
    // Another member of the station, who only reads.
    const viewer = await person([]);
    await db.user.create({
      data: {
        organizationId: station.id,
        accountId: viewer.id,
        role: "Consulta",
      },
    });
    await seedStartingCategories(db, station.id);
    const category = (name) =>
      db.category.findFirstOrThrow({
        where: { organizationId: station.id, name },
      });
    const mayor = await category("Carro bomba");
    const hoses = await category("Manguera");
    const nozzles = await category("Pitón");
    const place = (name) =>
      db.place.create({
        data: {
          organizationId: station.id,
          name,
          nameKey: name.toLowerCase().normalize("NFD").replace(/\p{M}/gu, ""),
        },
      });
    const store = await place("Bodega");
    const bay = await place("Sala de máquinas");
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
    const cart = await stored("B-1", "Carro de rescate", mayor.id, {
      placeId: bay.id,
    });
    const spare = await stored("B-2", "Carro de reserva", mayor.id, {
      placeId: store.id,
    });
    const retiredCart = await stored("B-9", "Carro dado de baja", mayor.id, {
      placeId: store.id,
      state: "DE_BAJA",
      decommissionedOn: new Date("2026-01-01T00:00:00.000Z"),
      decommissionReason: "Retirado por antigüedad",
    });
    const nozzle = await stored("P-1", "Pitón de 52 mm", nozzles.id, {
      containerId: cart.id,
    });
    const hose = await stored("M-1", "Manguera de 45 mm", hoses.id, {
      placeId: store.id,
    });
    const row = (asset) =>
      db.asset.findUniqueOrThrow({ where: { id: asset.id } });
    const where = async (asset) => {
      const { placeId, containerId, state, deletedAt } = await row(asset);
      return { placeId, containerId, state, deleted: deletedAt !== null };
    };

    web = await startWeb(db);
    const { origin, quiet, newPage } = web;
    const page = await newPage();
    const ui = onPage(() => page, origin);
    const { alerts, says, label, button, link, at, fits } = ui;
    const home = `/organizaciones/${station.id}`;
    const routeOf = (asset) => `${home}/activos/${asset.id}`;

    // What is sent to change an asset: the method, where and what. The
    // operation of a movement is the browser's own: it is told apart by being
    // one, not by its value.
    const sent = [];
    page.on("request", (request) => {
      if (request.method() === "GET") return;
      const { pathname } = new URL(request.url());
      if (pathname.includes("/assets")) {
        const body = request.postDataJSON() ?? undefined;
        if (body && "operationId" in body)
          body.operationId = UUID.test(body.operationId)
            ? "<operation>"
            : body.operationId;
        sent.push({
          route: `${request.method()} ${pathname.split("/assets")[1] || "/"}`,
          body,
        });
      }
    });
    const heading2 = (name) =>
      page.getByRole("heading", { level: 2, name, exact: true });
    const heading3 = (name) =>
      page.getByRole("heading", { level: 3, name, exact: true });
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
    const open = async (asset) => {
      await page.goto(`${origin}${routeOf(asset)}`);
      await ui.heading(asset.name);
      await quiet();
    };
    const list = async () => {
      await page.goto(`${origin}${home}`);
      await ui.inside(station.name);
      await quiet();
    };
    const choose = (name, option) =>
      label(name).selectOption({ label: option });
    const options = (name) => label(name).locator("option").allTextContents();
    const radio = (name) => page.getByRole("radio", { name, exact: true });
    const rows = () => page.locator("tbody tr");
    const codes = async () =>
      (
        await rows().evaluateAll((trs) =>
          trs.map((tr) => tr.querySelector("a")?.textContent),
        )
      ).sort();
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
    const edit = async (asset) => {
      await open(asset);
      await link("Editar").click();
      await ui.heading("Editar activo");
      await quiet();
    };
    const save = async () => {
      await button("Guardar").click();
    };
    /** The transfer form of the asset, from its page. */
    const moving = async (asset) => {
      await open(asset);
      await button("Trasladar").click();
      await ui.heading(asset.name);
      await heading3("Trasladar este activo").waitFor();
    };
    const transfer = () => button("Registrar traslado").click();
    const IN_BAY = "Carro B-1 · Sala de máquinas";

    // --- Someone who only reads sees where everything is, and is offered
    // nothing to change.
    await page.goto(`${origin}${home}`);
    await at("/ingresar");
    await ui.signIn(viewer);
    await ui.inside(station.name);
    await quiet();
    // The retired cart is left out of the list, as any retired asset is.
    assert.deepEqual(await codes(), ["B-1", "B-2", "M-1", "P-1"]);
    const text = (asset) =>
      rows()
        .filter({
          has: page.getByRole("link", { name: asset.code, exact: true }),
        })
        .innerText();
    // What is inside a cart has the cart and its place, as a phone shows them.
    assert.match(await text(nozzle), new RegExp(`Pitón · ${IN_BAY}`));
    assert.match(await text(hose), /Manguera · Bodega/);
    assert.match(await text(cart), /Carro bomba · Sala de máquinas/);
    await fits();
    // The place filter brings what is inside the carts there, with them.
    await choose("Lugar", "Sala de máquinas");
    await button("Buscar").click();
    await page.waitForURL(`${origin}${home}?lugar=${bay.id}`);
    await quiet();
    assert.deepEqual(await codes(), ["B-1", "P-1"]);
    await choose("Lugar", "Bodega");
    await button("Buscar").click();
    await page.waitForURL(`${origin}${home}?lugar=${store.id}`);
    await quiet();
    assert.deepEqual(await codes(), ["B-2", "M-1"]);

    // --- What is inside a cart says so, and the cart is a page of its own.
    await open(nozzle);
    assert.equal(
      (await details())["Lugar"],
      "Dentro del carro B-1 (Carro de rescate) · Sala de máquinas",
    );
    await none(heading2("Contenido"), link("Editar"));
    await link("B-1").click();
    await ui.heading(cart.name);
    await heading2("Contenido").waitFor();
    await quiet();
    assert.deepEqual(await codes(), ["P-1"]);
    assert.match(await text(nozzle), new RegExp(IN_BAY));
    await says("1 activo.");
    assert.equal((await details())["Lugar"], "Sala de máquinas");
    await fits();
    // What is not Material Mayor holds nothing; a cart with nothing says so.
    await open(hose);
    await none(heading2("Contenido"));
    await open(spare);
    await heading2("Contenido").waitFor();
    await says(NOT_STORED);
    // A cart given a baja holds nothing either, and shows no contents.
    await open(retiredCart);
    await none(heading2("Contenido"));
    await button("Cerrar sesión").click();
    await at("/ingresar");

    // --- A transfer puts an asset inside a cart, and sends only the cart.
    await page.goto(`${origin}${home}`);
    await ui.signIn(keeper);
    await ui.inside(station.name);
    await moving(hose);
    assert.equal(await radio("En un lugar").isChecked(), true);
    assert.equal(await radio("Dentro de un carro").isChecked(), false);
    await radio("Dentro de un carro").check();
    // Only a cart that was not given a baja is offered.
    assert.deepEqual((await options("Carro")).sort(), [
      "B-1 · Carro de rescate",
      "B-2 · Carro de reserva",
      "Elija un carro",
    ]);
    await none(label("Lugar"));
    // Without one chosen, nothing is sent and the field has the focus.
    sent.length = 0;
    await transfer();
    await says("Elija un carro.");
    await alerts(MARKED);
    await takesFocus(label("Carro"));
    assert.equal(await label("Carro").getAttribute("aria-invalid"), "true");
    assert.deepEqual(sent, []);
    await fits();
    await choose("Carro", "B-1 · Carro de rescate");
    await transfer();
    await says(MOVED);
    assert.deepEqual(sent, [
      {
        route: `POST /${hose.id}/movements`,
        body: {
          operationId: "<operation>",
          kind: "transfer",
          containerId: cart.id,
        },
      },
    ]);
    assert.deepEqual(await where(hose), {
      placeId: null,
      containerId: cart.id,
      state: "OPERATIVO",
      deleted: false,
    });
    // Until the cart is read, the page says only that it is inside one.
    await quiet();
    assert.equal(
      (await details())["Lugar"],
      "Dentro del carro B-1 (Carro de rescate) · Sala de máquinas",
    );
    // The cart lists both now.
    await link("B-1").click();
    await ui.heading(cart.name);
    await quiet();
    assert.deepEqual(await codes(), ["M-1", "P-1"]);
    await says("2 activos.");

    // --- Taking it out sends only the place; the cart it was in is let go.
    await moving(hose);
    await choose("Lugar", "Bodega");
    sent.length = 0;
    await transfer();
    await says(MOVED);
    assert.deepEqual(sent, [
      {
        route: `POST /${hose.id}/movements`,
        body: {
          operationId: "<operation>",
          kind: "transfer",
          placeId: store.id,
        },
      },
    ]);
    assert.deepEqual(await where(hose), {
      placeId: store.id,
      containerId: null,
      state: "OPERATIVO",
      deleted: false,
    });
    await quiet();
    assert.equal((await details())["Lugar"], "Bodega");

    // --- A new asset can be registered inside a cart.
    await list();
    await link("Nuevo activo").click();
    await ui.heading("Nuevo activo");
    await quiet();
    await label("Código").fill("M-2");
    await label("Nombre").fill("Manguera de 70 mm");
    await choose("Categoría", "Manguera");
    await radio("Dentro de un carro").check();
    await choose("Carro", "B-2 · Carro de reserva");
    sent.length = 0;
    await save();
    await says(SAVED);
    assert.equal(sent.length, 1);
    assert.equal(sent[0].route, "POST /");
    assert.equal(sent[0].body.containerId, spare.id);
    assert.equal("placeId" in sent[0].body, false);
    const second = await db.asset.findFirstOrThrow({
      where: { organizationId: station.id, code: "M-2" },
    });
    assert.deepEqual(await where(second), {
      placeId: null,
      containerId: spare.id,
      state: "OPERATIVO",
      deleted: false,
    });

    // --- What the API refuses about carts is told apart, on the field when
    // there is one, and changes nothing.
    // Material Mayor cannot be inside a cart.
    await edit(second);
    await choose("Categoría", "Carro escala");
    sent.length = 0;
    await save();
    // The edit has no cart to point at: the category carries the message.
    await says(
      "Este activo está dentro de un carro, y uno de Material Mayor no puede estar dentro de uno. Sáquelo primero con Trasladar, en la ficha del activo.",
    );
    await alerts(CHECK);
    await takesFocus(label("Categoría"));
    assert.equal(await label("Categoría").getAttribute("aria-invalid"), "true");
    assert.equal(sent.length, 1);
    assert.deepEqual(await where(second), {
      placeId: null,
      containerId: spare.id,
      state: "OPERATIVO",
      deleted: false,
    });
    // A cart with contents cannot be given a baja, nor deleted.
    await open(spare);
    await says("1 activo.");
    await button("Dar de baja").click();
    await label("Motivo").fill("Retirado mientras se probaba");
    await button("Dar de baja").last().click();
    await alerts(`No se registró la baja: ${WITH_CONTENTS}`);
    assert.equal((await row(spare)).state, "OPERATIVO");
    await button("Cancelar").click();
    await button("Eliminar").click();
    await button("Sí, eliminar").click();
    await alerts(`No se eliminó el activo: ${WITH_CONTENTS}`);
    assert.equal((await where(spare)).deleted, false);
    await button("Cancelar").click();
    // A category cannot leave Material Mayor while its carts hold something,
    // nor enter it while what is inside carts is of it.
    await page.goto(`${origin}${home}/categorias/${mayor.id}/editar`);
    await choose("Grupo", "Material Menor");
    await save();
    await says(
      "Hay carros de esta categoría con contenido: debe seguir siendo de Material Mayor.",
    );
    assert.equal(
      (await db.category.findUniqueOrThrow({ where: { id: mayor.id } })).group,
      "MaterialMayor",
    );
    await page.goto(`${origin}${home}/categorias/${hoses.id}/editar`);
    await choose("Grupo", "Material Mayor");
    await save();
    await says(
      "Hay activos de esta categoría dentro de carros: no puede ser de Material Mayor.",
    );
    assert.equal(
      (await db.category.findUniqueOrThrow({ where: { id: hoses.id } })).group,
      "MaterialMenor",
    );

    // --- A baja of what is inside a cart takes it out, to the cart's place.
    await open(nozzle);
    await button("Dar de baja").click();
    await label("Motivo").fill("Dañado en el incendio");
    await button("Dar de baja").last().click();
    await says(RECORDED);
    assert.deepEqual(await where(nozzle), {
      placeId: bay.id,
      containerId: null,
      state: "DE_BAJA",
      deleted: false,
    });
    await quiet();
    assert.equal((await details())["Lugar"], "Sala de máquinas");

    // --- A cart emptied can be given a baja, and is no longer offered.
    await moving(second);
    await choose("Lugar", "Bodega");
    await transfer();
    await says(MOVED);
    await open(spare);
    await says(NOT_STORED);
    await button("Dar de baja").click();
    await label("Motivo").fill("Retirado por antigüedad");
    await button("Dar de baja").last().click();
    await says(RECORDED);
    assert.equal((await row(spare)).state, "DE_BAJA");
    // The notice comes before the page has read the asset again.
    await says("Este activo está dado de baja y ya no se puede editar.");
    await none(heading2("Contenido"));
    await moving(hose);
    await radio("Dentro de un carro").check();
    assert.deepEqual((await options("Carro")).sort(), [
      "B-1 · Carro de rescate",
      "Elija un carro",
    ]);
    await fits();

    await ui.keepsNothing();
    assert.deepEqual(web.problems, []);
    console.log("PASS carts in Chromium");
    process.exitCode = 0;
  } finally {
    await web?.close();
    await db.$disconnect();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
