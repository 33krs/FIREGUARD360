if (process.env.FIREGUARD_TEST_ISOLATED !== "1") {
  throw new Error("An explicitly isolated test database is required");
}
// Fail unless the last line is reached: an event loop that empties early would
// otherwise exit as a success.
process.exitCode = 1;
// Label sheets, end to end: assets chosen in the list, a whole place and the
// contents of a cart are saved as a PDF whose QRs carry the public address of
// each asset, and whoever only reads is offered none of it. The real API, the real Vite dev
// server and Chromium.
const console = require("node:console");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { URL } = require("node:url");
const { accounts, onPage, startWeb } = require("./web-harness.cjs");
const { readLabels } = require("./pdf-labels.cjs");
const root = process.env.RUNTIME_DIR;
const { createDatabaseClient } = require(path.join(root, "common/database.js"));
const { seedStartingCategories } = require(
  path.join(root, "modules/inventario/aplicacion/starting-categories.js"),
);
const { issueQrToken } = require(
  path.join(root, "modules/inventario/dominio/qr-token.js"),
);

const HINT = "Marque en la lista los activos cuyas etiquetas quiera imprimir.";
const READY = "Las etiquetas están listas.";
const NOT = "No se generaron las etiquetas";
const CM = 72 / 2.54;
// The public address the API started with: the harness names it before the web
// has a port, and the API keeps the one it read.
const PUBLIC_URL = "https://localhost/";

(async () => {
  const db = createDatabaseClient(process.env.DATABASE_URL);
  let web;
  try {
    const person = await accounts(db);
    const keeper = await person([["Cuartel (etiquetas)", "EncargadoMaterial"]]);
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
    const place = (name) =>
      db.place.create({
        data: { organizationId: station.id, name, nameKey: name.toLowerCase() },
      });
    const bay = await place("Sala");
    const store = await place("Bodega");
    await place("Patio");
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
    const inCart = await stored("M-9", "Manguera del carro", hoses.id, {
      containerId: cart.id,
    });
    const first = await stored("M-1", "Manguera de 45 mm", hoses.id, {
      placeId: store.id,
    });
    const second = await stored("M-2", "Manguera de 70 mm", hoses.id, {
      placeId: store.id,
    });
    await stored("R-1", "Manguera retirada", hoses.id, {
      placeId: store.id,
      state: "DE_BAJA",
      decommissionedOn: new Date("2026-01-01T00:00:00.000Z"),
      decommissionReason: "Rota",
    });

    web = await startWeb(db);
    const { origin, quiet, newPage } = web;
    const page = await newPage();
    const ui = onPage(() => page, origin);
    const { alerts, says, label, button, link, at, fits } = ui;
    const home = `/organizaciones/${station.id}`;

    // What is asked of the API for a sheet.
    const sent = [];
    page.on("request", (request) => {
      if (!new URL(request.url()).pathname.endsWith("/labels")) return;
      sent.push(request.postDataJSON());
    });
    const box = (name) => page.getByRole("checkbox", { name, exact: true });
    const boxes = () => page.getByRole("checkbox");
    const generate = () => button("Generar etiquetas");
    const download = () => link("Descargar etiquetas.pdf");
    const gone = async (...locators) => {
      for (const locator of locators)
        assert.equal(await locator.count(), 0, `${page.url()} ${locator}`);
    };
    const open = async (route, title) => {
      await page.goto(`${origin}${route}`);
      await ui.heading(title);
      await quiet();
    };

    /** Two frames on, so what an effect adds is there to be seen. */
    const painted = () =>
      page.evaluate(
        () =>
          new Promise((done) =>
            globalThis.requestAnimationFrame(() =>
              globalThis.requestAnimationFrame(done),
            ),
          ),
      );
    /** Generate, save the file as a person would and read what it holds. */
    const saved = async () => {
      await generate().click();
      await says(READY);
      // The keyboard lands on the way to save it.
      await page.waitForFunction(
        () => globalThis.document.activeElement?.tagName === "A",
      );
      const [file] = await Promise.all([
        page.waitForEvent("download"),
        download().click(),
      ]);
      assert.equal(file.suggestedFilename(), "etiquetas.pdf");
      return readLabels(fs.readFileSync(await file.path()));
    };
    /** Each label opens one of the assets, in the order and size expected. */
    const opens = (labels, assets, side = 3) => {
      assert.deepEqual(
        labels.map(({ address }) => address),
        assets.map(({ qrToken }) => `${PUBLIC_URL}q/${qrToken}`),
      );
      for (const { box: drawn } of labels)
        assert.ok(Math.abs(drawn.right - drawn.left - side * CM) < 0.5);
    };

    // --- Someone who only reads is offered no labels.
    await page.goto(`${origin}${home}`);
    await at("/ingresar");
    await ui.signIn(viewer);
    await ui.inside(station.name);
    await quiet();
    await gone(boxes(), page.getByText(HINT), generate());
    await open(`${home}/lugares`, "Lugares");
    await gone(button("Etiquetas de Bodega"), generate());
    await open(`${home}/activos/${cart.id}`, cart.name);
    await says(inCart.name);
    await gone(boxes(), generate());
    await button("Cerrar sesión").click();
    await at("/ingresar");

    // --- Assets chosen in the list.
    await ui.signIn(keeper);
    await ui.inside(station.name);
    await quiet();
    await says(HINT);
    await gone(generate(), box("Elegir R-1"));
    await box("Elegir M-2").check();
    await says("1 activo elegido.");
    await box("Elegir M-1").check();
    await says("2 activos elegidos.");
    await fits();
    // By code, whatever the order they were marked in.
    opens(await saved(), [first, second]);
    assert.deepEqual(sent.at(-1).size, 3);
    assert.deepEqual(
      [...sent.at(-1).assetIds].sort(),
      [first.id, second.id].sort(),
    );
    await fits();
    // Another size is another document: what was offered is gone.
    await label("Tamaño del QR").selectOption({ label: "5 × 5 cm" });
    await gone(download());
    opens(await saved(), [first, second], 5);
    // So is another selection.
    await box("Elegir M-1").uncheck();
    await gone(download());
    // Going back does not bring the old document back: what it holds may have
    // changed since, and the keyboard stays where it is.
    await box("Elegir M-1").check();
    await says("2 activos elegidos.");
    await painted();
    await gone(download());
    assert.equal(
      await page.evaluate(() =>
        globalThis.document.activeElement?.getAttribute("aria-label"),
      ),
      "Elegir M-1",
    );
    await button("Quitar selección").click();
    await says(HINT);
    // What was pressed is gone: the keyboard is taken to what stands there.
    await painted();
    assert.equal(
      await page.evaluate(() => globalThis.document.activeElement?.textContent),
      HINT,
    );
    assert.equal(await box("Elegir M-2").isChecked(), false);

    // All that is shown, and another search starts again.
    await box("Elegir todos los que se muestran").check();
    await says("4 activos elegidos.");
    await label("Lugar").selectOption({ label: "Bodega" });
    await button("Buscar").click();
    await quiet();
    await says(HINT);
    await gone(generate());

    // One given a baja meanwhile makes no sheet, and it says why.
    await box("Elegir M-1").check();
    await db.asset.update({
      where: { id: first.id },
      data: {
        state: "DE_BAJA",
        decommissionedOn: new Date("2026-02-01T00:00:00.000Z"),
        decommissionReason: "Rota",
      },
    });
    await generate().click();
    await alerts(`${NOT}: alguno de los activos elegidos está dado de baja.`);
    await gone(download());

    // --- A whole place, with what its carts hold.
    await open(`${home}/lugares`, "Lugares");
    await button("Etiquetas de Sala").click();
    await fits();
    opens(await saved(), [cart, inCart]);
    assert.deepEqual(sent.at(-1), { size: 3, placeId: bay.id });
    // One at a time on the screen, and it closes.
    await button("Etiquetas de Patio").click();
    assert.equal(await generate().count(), 1);
    await gone(download());
    await generate().click();
    await alerts(`${NOT}: no hay activos para etiquetar.`);
    await button("Etiquetas de Patio").click();
    await gone(generate());

    // --- The contents of a cart, from its page.
    await open(`${home}/activos/${cart.id}`, cart.name);
    await says(inCart.name);
    opens(await saved(), [inCart]);
    assert.deepEqual(sent.at(-1), { size: 3, containerId: cart.id });
    await fits();

    // --- A repeated click asks once, and the answer to what is no longer asked
    // is not offered.
    await open(home, "Activos");
    await box("Elegir M-2").check();
    let arrive;
    const held = () => new Promise((done) => (arrive = done));
    let waiting = held();
    await page.route("**/labels", (route) => arrive(route));
    const asks = sent.length;
    await generate().dblclick();
    const held1 = await waiting;
    await label("Tamaño del QR").selectOption({ label: "2 × 2 cm" });
    await painted();
    assert.equal(sent.length - asks, 1);
    await held1.continue();
    await generate().waitFor();
    await painted();
    await gone(download());
    // The answer does not take the keyboard from who went on to something else.
    waiting = held();
    await generate().click();
    const held2 = await waiting;
    await label("Buscar").focus();
    await held2.continue();
    await download().waitFor();
    await painted();
    assert.equal(
      await page.evaluate(() => globalThis.document.activeElement?.id),
      await label("Buscar").getAttribute("id"),
    );
    await page.unroute("**/labels");
    // The way to save it is outlined as the other controls of its kind are.
    const outline = (locator) =>
      locator.evaluate(
        (node) => globalThis.getComputedStyle(node).borderTopColor,
      );
    assert.equal(
      await outline(download()),
      await outline(button("Quitar selección")),
    );

    // --- A place takes in what its inner places hold.
    const shelf = await db.place.create({
      data: {
        organizationId: station.id,
        parentId: store.id,
        name: "Estante",
        nameKey: "estante",
      },
    });
    const inner = await stored("M-3", "Manguera del estante", hoses.id, {
      placeId: shelf.id,
    });
    await open(`${home}/lugares`, "Lugares");
    await button("Etiquetas de Bodega").click();
    opens(await saved(), [second, inner]);

    // --- Where nothing can have a label, nothing is offered to be chosen.
    await open(`${home}?estado=de-baja`, "Activos");
    await says("R-1");
    await gone(boxes(), page.getByText(HINT), generate());

    assert.deepEqual(web.problems, []);
    console.log("PASS labels in Chromium");
    process.exitCode = 0;
  } finally {
    await web?.close();
    await db.$disconnect();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
