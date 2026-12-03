if (process.env.FIREGUARD_TEST_ISOLATED !== "1") {
  throw new Error("An explicitly isolated test database is required");
}
// Fail unless the last line is reached: an event loop that empties early would
// otherwise exit as a success.
process.exitCode = 1;
// The photos of an asset end to end: adding, choosing the main one, removing,
// what is said when it cannot be done and what each role sees. The real API,
// the real S3 server, the real Vite dev server and Chromium.
const console = require("node:console");
const assert = require("node:assert/strict");
const path = require("node:path");
const { Buffer } = require("node:buffer");
const { createRequire } = require("node:module");
const { setTimeout: delay } = require("node:timers/promises");
const { URL } = require("node:url");
const { accounts, onPage, startWeb } = require("./web-harness.cjs");
const root = process.env.RUNTIME_DIR;
const sharp = createRequire(path.join(root, "package.json"))("sharp");
const { createDatabaseClient } = require(path.join(root, "common/database.js"));
const { seedStartingCategories } = require(
  path.join(root, "modules/inventario/aplicacion/starting-categories.js"),
);
const { issueQrToken } = require(
  path.join(root, "modules/inventario/dominio/qr-token.js"),
);

const NONE = "Este activo no tiene fotografías.";
const ADDED = "Se agregó la fotografía.";
const FULL = "El activo tiene 5 fotografías, el máximo.";
const NOT_ADDED = "No se agregó la fotografía:";

(async () => {
  const db = createDatabaseClient(process.env.DATABASE_URL);
  let web;
  try {
    const person = await accounts(db);
    const keeper = await person([["Cuartel (fotos)", "EncargadoMaterial"]]);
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
    const category = await db.category.findFirst({
      where: { organizationId: station.id, name: "Casco" },
    });
    const place = await db.place.create({
      data: { organizationId: station.id, name: "Sala", nameKey: "sala" },
    });
    const axe = await db.asset.create({
      data: {
        organizationId: station.id,
        categoryId: category.id,
        placeId: place.id,
        code: "FOTO-01",
        codeKey: "foto-01",
        name: "Casco fotografiado",
        state: "OPERATIVO",
        qrToken: issueQrToken(),
      },
    });
    const png = (background) =>
      sharp({ create: { width: 600, height: 400, channels: 3, background } })
        .png()
        .toBuffer();
    const red = await png("#a33");
    const blue = await png("#33a");

    web = await startWeb(db);
    const { origin, asked, quiet, newPage } = web;
    const page = await newPage();
    const ui = onPage(() => page, origin);
    const { heading, alerts, says, button, at, fits } = ui;
    const home = `/organizaciones/${station.id}`;
    const route = `${home}/activos/${axe.id}`;
    const API = `**/api/v1/organizations/${station.id}/assets/${axe.id}/photos`;

    const rows = () =>
      db.assetPhoto.findMany({
        where: { assetId: axe.id },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        select: { id: true, main: true },
      });
    const mains = async () => (await rows()).map(({ main }) => main);
    const sent = (method) =>
      asked.filter(
        (line) => line.startsWith(`${method} `) && line.includes("/photos"),
      ).length;
    const input = () => ui.label("Agregar una fotografía");
    const choose = (buffer, name = "foto.png") =>
      input().setInputFiles({ name, mimeType: "image/png", buffer });
    const photo = (number) =>
      page.getByRole("img", {
        name: `Fotografía ${number} del activo ${axe.code}`,
      });
    /** The photo is drawn from the storage, through its signed address. */
    const drawn = async (number) => {
      await photo(number).waitFor();
      await page.waitForFunction(
        (image) => image.complete && image.naturalWidth > 0,
        await photo(number).elementHandle(),
      );
    };
    const add = async (buffer) => {
      const before = (await rows()).length;
      await choose(buffer);
      await drawn(before + 1);
      await quiet();
      assert.equal((await rows()).length, before + 1);
    };
    const takesFocus = async (locator) => {
      const element = await locator.elementHandle();
      await page.waitForFunction(
        (target) => target === globalThis.document.activeElement,
        element,
      );
    };
    const none = async (...locators) => {
      for (const locator of locators)
        assert.equal(await locator.count(), 0, `${page.url()} ${locator}`);
    };

    /** Signed in as that one, on the asset's page. */
    const enter = async (who) => {
      await at("/ingresar");
      await ui.signIn(who);
      await at(home);
      await ui.inside(station.name);
      await page.goto(`${origin}${route}`);
      await heading(axe.name);
    };

    await page.goto(`${origin}/ingresar`);
    await enter(keeper);
    await says(NONE);
    // Only the accepted types are declared, so that a phone hands over a JPEG.
    assert.equal(
      await input().getAttribute("accept"),
      "image/jpeg,image/png,image/webp",
    );

    // The first photo is the main one.
    await add(red);
    await says(ADDED);
    await says("Principal");
    assert.deepEqual(await mains(), [true]);
    // The same file can be chosen again.
    await add(red);
    assert.deepEqual(await mains(), [true, false]);
    await none(button("Marcar la fotografía 1 como principal"));
    // The input is emptied, so that choosing the same file counts again.
    assert.equal(await input().inputValue(), "");

    // Another change leaves no removal question open, nor says it is removing.
    let letGo;
    const wait = new Promise((resolve) => (letGo = resolve));
    await page.route(`${API}/*/main`, async (handled) => {
      await wait;
      await handled.fulfill({ status: 503 });
    });
    await button("Quitar la fotografía 1").click();
    await button("Marcar la fotografía 2 como principal").click();
    await none(button("Quitando…"), button("Sí, quitar"));
    letGo();
    await alerts("No se cambió la fotografía principal:");
    await quiet();
    await page.unroute(`${API}/*/main`);

    // Cancelling and a removal that fails give the focus back to their button.
    await button("Quitar la fotografía 1").focus();
    await page.keyboard.press("Enter");
    await takesFocus(button("Cancelar"));
    await page.keyboard.press("Enter");
    await takesFocus(button("Quitar la fotografía 1"));
    await page.route(`${API}/*`, (handled) =>
      handled.request().method() === "DELETE"
        ? handled.fulfill({ status: 503 })
        : handled.continue(),
    );
    await button("Quitar la fotografía 1").click();
    await button("Sí, quitar").click();
    await alerts("No se quitó la fotografía:");
    await takesFocus(button("Quitar la fotografía 1"));
    await quiet();
    await page.unroute(`${API}/*`);

    // Images that keep failing do not read the list over and over.
    const storage = new URL(process.env.S3_ENDPOINT).origin;
    const stored = (url) => url.origin === storage;
    const broken = async (handled) => {
      await delay(1200);
      await handled.fulfill({ status: 404 }).catch(() => {});
    };
    const lists = () =>
      asked.filter(
        (line) => line.startsWith("GET /api/") && line.endsWith("/photos"),
      ).length;
    await page.route(stored, broken);
    const listed = lists();
    await page.reload();
    await heading(axe.name);
    await delay(9000);
    assert.ok(lists() - listed <= 3, `${lists() - listed} lists in 9 s`);
    await page.unroute(stored, broken);

    // An address that fails once is read again, and the photo is drawn.
    const failed = new Set();
    const once = async (handled) => {
      const { pathname } = new URL(handled.request().url());
      if (failed.has(pathname)) return handled.continue();
      failed.add(pathname);
      await delay(1200);
      await handled.fulfill({ status: 403 });
    };
    await page.route(stored, once);
    await page.reload();
    await heading(axe.name);
    await drawn(1);
    await drawn(2);
    assert.equal(failed.size, 2);
    await quiet();
    await page.unroute(stored, once);

    // Another one can be chosen.
    await button("Marcar la fotografía 2 como principal").click();
    await says("Se cambió la fotografía principal.");
    await quiet();
    assert.deepEqual(await mains(), [false, true]);

    // Removing asks first, with the safe answer under the keyboard.
    const removals = sent("DELETE");
    await button("Quitar la fotografía 2").click();
    await takesFocus(button("Cancelar"));
    await page.keyboard.press("Enter");
    await none(button("Sí, quitar"));
    assert.equal(sent("DELETE"), removals);
    // Two clicks send once, and the other becomes the main one.
    await button("Quitar la fotografía 2").click();
    await button("Sí, quitar").dblclick();
    await says("Se quitó la fotografía.");
    await quiet();
    assert.equal(sent("DELETE"), removals + 1);
    assert.deepEqual(await mains(), [true]);
    await none(photo(2));

    // A file too large is not even sent; one that is no image is refused.
    const posts = sent("POST");
    await choose(Buffer.alloc(10 * 1024 * 1024 + 1));
    await alerts(`${NOT_ADDED} el archivo pesa más de 10 MB.`);
    assert.equal(sent("POST"), posts);
    await choose(Buffer.from("esto no es una imagen"));
    await alerts(`${NOT_ADDED} solo se aceptan imágenes JPEG, PNG o WebP.`);
    await quiet();

    // What the API says when it is busy, and an answer that never comes.
    for (const [status, message] of [
      [429, /usted ya tiene varias subidas en curso/],
      [503, /el servidor no pudo atenderlo ahora/],
      [null, /No se pudo confirmar que se agregó la fotografía\./],
    ]) {
      await page.route(API, (handled) => {
        if (handled.request().method() !== "POST") return handled.continue();
        return status ? handled.fulfill({ status }) : handled.abort();
      });
      await input().focus();
      await choose(blue);
      await alerts(message);
      // A refused upload leaves the keyboard where it was.
      await takesFocus(input());
      await quiet();
      await page.unroute(API);
    }
    assert.equal((await rows()).length, 1);

    // While one is on its way no other can be sent.
    let release;
    const held = new Promise((resolve) => (release = resolve));
    await page.route(API, async (handled) => {
      if (handled.request().method() === "POST") await held;
      await handled.continue();
    });
    await input().focus();
    await choose(blue);
    await says("Subiendo la fotografía…");
    await takesFocus(input());
    assert.equal(await input().getAttribute("aria-disabled"), "true");
    // It opens no chooser meanwhile.
    let choosers = 0;
    const opened = () => (choosers += 1);
    page.on("filechooser", opened);
    await input().click({ force: true });
    await delay(300);
    page.off("filechooser", opened);
    assert.equal(choosers, 0);
    assert.equal(
      await button("Quitar la fotografía 1").getAttribute("aria-disabled"),
      "true",
    );
    // Left and opened again, the asset still knows one is on its way.
    await ui.link("Volver a Activos").click();
    await ui.link(axe.code).click();
    await drawn(1);
    assert.equal(await input().getAttribute("aria-disabled"), "true");
    release();
    await drawn(2);
    await quiet();
    await page.unroute(API);

    // Five at most.
    for (const buffer of [red, blue, red]) await add(buffer);
    await says(FULL);
    await none(input());
    await fits();

    // Where the API has no routes for photos, and when they cannot be read.
    for (const [status, message] of [
      [404, () => says("Las fotografías no están disponibles.")],
      [500, () => alerts(/No se pudo cargar\./)],
    ]) {
      await page.route(API, (handled) => handled.fulfill({ status }));
      await page.reload();
      await heading(axe.name);
      await message();
      await quiet();
      await none(input(), photo(1));
      await page.unroute(API);
    }
    await button("Volver a cargar").click();
    await drawn(5);

    // Who only reads sees the photos and no way to change them.
    await button("Cerrar sesión").click();
    await enter(viewer);
    await drawn(1);
    await drawn(5);
    const controls = () => [
      input(),
      page.getByRole("button", { name: /^Quitar la fotografía/ }),
      page.getByRole("button", { name: /como principal$/ }),
    ];
    await none(...controls());

    // An asset given a baja keeps its photos, and they are not changed.
    await db.asset.update({
      where: { id: axe.id },
      data: {
        state: "DE_BAJA",
        decommissionedOn: new Date("2026-01-01T00:00:00.000Z"),
        decommissionReason: "Retirado",
      },
    });
    await button("Cerrar sesión").click();
    await enter(keeper);
    await drawn(5);
    await none(...controls(), page.getByText(FULL));

    await ui.keepsNothing();
    assert.deepEqual(web.problems, []);
    console.log("PASS the photos of an asset in Chromium");
    process.exitCode = 0;
  } finally {
    await web?.close();
    await db.$disconnect();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
