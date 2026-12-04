if (process.env.FIREGUARD_TEST_ISOLATED !== "1") {
  throw new Error("An explicitly isolated test database is required");
}
// Fail unless the last line is reached: an event loop that empties early would
// otherwise exit as a success.
process.exitCode = 1;
// The list of assets end to end: pages, search, filters and the address that
// holds them, in the real API, the real Vite dev server and Chromium.
const console = require("node:console");
const assert = require("node:assert/strict");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const { URL, URLSearchParams } = require("node:url");
const { accounts, onPage, startWeb } = require("./web-harness.cjs");
const root = process.env.RUNTIME_DIR;
const { createDatabaseClient } = require(path.join(root, "common/database.js"));
const { seedStartingCategories } = require(
  path.join(root, "modules/inventario/aplicacion/starting-categories.js"),
);
const { issueQrToken } = require(
  path.join(root, "modules/inventario/dominio/qr-token.js"),
);
const { assetSearchKey } = require(
  path.join(root, "modules/inventario/dominio/asset-list.js"),
);

const NONE = "Ningún activo coincide con la búsqueda.";
const WORDS = "Use hasta 8 palabras distintas.";
const FIRST = "Se muestran 50 activos; hay más.";

(async () => {
  const db = createDatabaseClient(process.env.DATABASE_URL);
  let web;
  try {
    const person = await accounts(db);
    const keeper = await person([["Cuartel (listado)", "EncargadoMaterial"]]);
    const [station] = keeper.organizations;
    await seedStartingCategories(db, station.id);

    const category = (name) =>
      db.category.findFirstOrThrow({
        where: { organizationId: station.id, name },
      });
    const place = (name, parentId = null) =>
      db.place.create({
        data: {
          organizationId: station.id,
          parentId,
          name,
          nameKey: name.toLowerCase(),
        },
      });
    const machines = await place("Sala de máquinas");
    const shelf = await place("Estante A", machines.id);
    const yard = await place("Patio");
    const helmet = await category("Casco");
    const nozzle = await category("Pitón");
    const hose = await category("Manguera");

    /** The newest of these is the last of the minutes of 2020. */
    const minute = (number) => new Date(Date.UTC(2020, 0, 1, 0, number));
    const asset = (code, name, where, kind, data = {}) => ({
      organizationId: station.id,
      categoryId: kind.id,
      placeId: where.id,
      code,
      codeKey: code.toLowerCase(),
      name,
      state: "OPERATIVO",
      qrToken: issueQrToken(),
      searchKey: assetSearchKey({
        code,
        name,
        serialNumber: data.serialNumber ?? null,
      }),
      ...data,
    });
    // 120 in the yard, then three older ones, so that there are three pages.
    await db.asset.createMany({
      data: Array.from({ length: 120 }, (_, index) => {
        const code = `LST-${String(index + 1).padStart(3, "0")}`;
        return asset(code, `Activo ${code}`, yard, helmet, {
          createdAt: minute(index + 1),
        });
      }),
    });
    const OLDER = { createdAt: new Date(Date.UTC(2019, 0, 1)) };
    await db.asset.createMany({
      data: [
        asset("PIT-1", "Pitón de 52 mm", shelf, nozzle, OLDER),
        asset("MAN-1", "Manguera de 25 mm", machines, hose, {
          ...OLDER,
          state: "EN_MANTENCION",
        }),
        asset("OLD-1", "Casco retirado", yard, helmet, {
          createdAt: new Date(Date.UTC(2018, 0, 1)),
          state: "DE_BAJA",
          decommissionedOn: new Date("2026-01-01T00:00:00.000Z"),
          decommissionReason: "Retirado",
        }),
      ],
    });

    web = await startWeb(db);
    const { origin, quiet, newPage } = web;
    const page = await newPage();
    const ui = onPage(() => page, origin);
    const { alerts, says, label, button, link, at, fits } = ui;
    const home = `/organizaciones/${station.id}`;

    // What the API is asked for, by its query.
    const listed = [];
    page.on("request", (request) => {
      const { pathname, search } = new URL(request.url());
      if (pathname === `/api/v1/organizations/${station.id}/assets`)
        listed.push(search);
    });
    const rows = () => page.locator("tbody tr");
    // The one link of a row is the code: whoever manages has a box before it.
    const codes = () => page.locator("tbody tr a").allTextContents();
    const row = (code) =>
      page
        .getByRole("row")
        .filter({ has: page.getByRole("link", { name: code, exact: true }) });
    const choose = (name, option) =>
      label(name).selectOption({ label: option });
    const chosen = (name) =>
      label(name).evaluate((select) => select.selectedOptions[0].label);
    const search = (text) => label("Buscar").fill(text);
    const submit = () => button("Buscar").click();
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
    const open = async (route = home) => {
      await page.goto(`${origin}${route}`);
      await quiet();
    };

    // --- The pages: 50 at a time, newest first, and what is retired is left out.
    await page.goto(`${origin}${home}`);
    await at("/ingresar");
    await ui.signIn(keeper);
    await ui.inside(station.name);
    await says(FIRST);
    assert.equal(await rows().count(), 50);
    assert.equal((await codes())[0], "LST-120");
    assert.equal(listed.at(-1), "");
    await fits();
    await button("Cargar más").click();
    await says("Se muestran 100 activos; hay más.");
    assert.equal(await rows().count(), 100);
    assert.match(listed.at(-1), /^\?cursor=/);
    await button("Cargar más").click();
    await says("122 activos.");
    assert.equal(await rows().count(), 122);
    await none(button("Cargar más"));
    await row("PIT-1").waitFor();
    // A baja is only listed when it is asked for.
    await none(row("OLD-1"));

    // --- A search ignores case and accents, and goes to the address, where it
    // can be gone back to. The form is not made again, so the focus stays.
    await search("piton");
    await label("Buscar").press("Enter");
    await at(`${home}?buscar=piton`);
    await says("1 activo.");
    assert.deepEqual(await codes(), ["PIT-1"]);
    assert.equal(listed.at(-1), "?q=piton");
    await takesFocus(label("Buscar"));
    await page.goBack();
    await at(home);
    await says("122 activos.");
    assert.equal(await label("Buscar").inputValue(), "");
    await page.goForward();
    await at(`${home}?buscar=piton`);
    assert.equal(await label("Buscar").inputValue(), "piton");
    // The address alone is enough, typed with the accent and in capitals.
    await open(`${home}?buscar=${encodeURIComponent("PITÓN")}`);
    await row("PIT-1").waitFor();
    assert.deepEqual(await codes(), ["PIT-1"]);
    assert.equal(await label("Buscar").inputValue(), "PITÓN");

    // --- The filters: a place holds what is inside it.
    await open();
    await says(FIRST);
    await choose("Categoría", "Manguera");
    await submit();
    await at(`${home}?categoria=${hose.id}`);
    await row("MAN-1").waitFor();
    assert.deepEqual(await codes(), ["MAN-1"]);
    await choose("Categoría", "Todas las categorías");
    await choose("Lugar", "Sala de máquinas");
    await submit();
    await at(`${home}?lugar=${machines.id}`);
    await row("PIT-1").waitFor();
    assert.deepEqual((await codes()).sort(), ["MAN-1", "PIT-1"]);
    await choose("Lugar", "Sala de máquinas > Estante A");
    await submit();
    await says("1 activo.");
    assert.deepEqual(await codes(), ["PIT-1"]);
    await choose("Lugar", "Todos los lugares");
    await choose("Estado", "En mantención");
    await submit();
    await at(`${home}?estado=en-mantencion`);
    await row("MAN-1").waitFor();
    assert.deepEqual(await codes(), ["MAN-1"]);
    await choose("Estado", "De baja");
    await submit();
    await at(`${home}?estado=de-baja`);
    await row("OLD-1").waitFor();
    assert.deepEqual(await codes(), ["OLD-1"]);
    await row("OLD-1").getByText("De baja").waitFor();
    assert.equal(listed.at(-1), "?state=DE_BAJA");

    // --- Everything at once, and nothing found: the way out is one link.
    await choose("Estado", "Todos menos los dados de baja");
    await choose("Categoría", "Casco");
    await search("manguera");
    await submit();
    await says(NONE);
    assert.equal(await rows().count(), 0);
    assert.deepEqual(Object.fromEntries(new URLSearchParams(listed.at(-1))), {
      q: "manguera",
      categoryId: helmet.id,
    });
    await link("Quitar filtros").click();
    await at(home);
    await row("LST-120").waitFor();
    assert.equal(await label("Buscar").inputValue(), "");
    assert.equal(await chosen("Categoría"), "Todas las categorías");
    await none(link("Quitar filtros"));

    // --- A search the API would refuse is said, not asked, and fixing it works.
    await open();
    await says(FIRST);
    let asked = listed.length;
    await search("a b c d e f g h i");
    await submit();
    await says(WORDS);
    await takesFocus(label("Buscar"));
    assert.equal(await label("Buscar").getAttribute("aria-invalid"), "true");
    assert.equal(listed.length, asked);
    assert.equal(page.url(), `${origin}${home}`);
    await search("zzz");
    await submit();
    await says(NONE);
    await none(page.getByText(WORDS));
    // The same, when it comes from the address.
    asked = listed.length;
    await open(`${home}?buscar=${encodeURIComponent("a b c d e f g h i")}`);
    await says(WORDS);
    assert.equal(
      listed.length,
      asked,
      "asked for a search it knew was refused",
    );
    await none(page.getByRole("table"), button("Cargar más"));
    await open(`${home}?buscar=${encodeURIComponent("a\u0000b")}`);
    await says("Hay caracteres que no se pueden buscar.");
    // What cannot be asked for is left out of the address, not sent.
    await open(`${home}?categoria=x&lugar=..%2F..&estado=otro&buscar=%20`);
    await says(FIRST);
    assert.equal(listed.at(-1), "");
    await none(link("Quitar filtros"));
    // A category that is gone is said, and nothing is listed under it.
    const gone = randomUUID();
    await open(`${home}?categoria=${gone}`);
    await says(NONE);
    assert.equal(await chosen("Categoría"), "Ya no existe");
    assert.equal(listed.at(-1), `?categoryId=${gone}`);

    // --- A page that fails keeps the ones before it, and is asked again.
    await open();
    await says(FIRST);
    const failing = /\/assets\?cursor=/;
    const fail = (route) =>
      route.fulfill({
        status: 500,
        contentType: "application/json",
        body: JSON.stringify({ statusCode: 500, message: "Internal" }),
      });
    await page.route(failing, fail);
    await button("Cargar más").click();
    await alerts(/^No se pudo cargar\. El servidor tuvo un problema/);
    assert.equal(await rows().count(), 50);
    await none(button("Cargar más"));
    await page.unroute(failing, fail);
    await button("Volver a cargar").click();
    await says("Se muestran 100 activos; hay más.");
    assert.equal(await rows().count(), 100);
    await none(page.getByRole("alert"));
    await fits();

    await ui.keepsNothing();
    assert.deepEqual(web.problems, []);
    console.log("PASS the list of assets in Chromium");
    process.exitCode = 0;
  } finally {
    await web?.close();
    await db.$disconnect();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
