if (process.env.FIREGUARD_TEST_ISOLATED !== "1") {
  throw new Error("An explicitly isolated test database is required");
}
// Fail unless the last line is reached: an event loop that empties early would
// otherwise exit as a success.
process.exitCode = 1;
// The QR codes end to end: the code an asset shows, what scanning it opens,
// signing in on the way and replacing a code. The real API, the real Vite dev
// server and Chromium; the code is read back from the pixels on the screen.
const console = require("node:console");
const assert = require("node:assert/strict");
const path = require("node:path");
const jsQR = require("jsqr");
const { accounts, onPage, startWeb } = require("./web-harness.cjs");
const root = process.env.RUNTIME_DIR;
const { createDatabaseClient } = require(path.join(root, "common/database.js"));
const { seedStartingCategories } = require(
  path.join(root, "modules/inventario/aplicacion/starting-categories.js"),
);
const { issueQrToken } = require(
  path.join(root, "modules/inventario/dominio/qr-token.js"),
);

const ENDED = "Su sesión terminó. Ingrese nuevamente.";
const NOT_FOUND = "No se encontró ningún activo con este código QR.";
const GENERATED =
  "Se generó un código nuevo. La etiqueta anterior dejó de funcionar.";
const UNCONFIRMED = /^No se pudo confirmar que se generó un código nuevo\./;
const UNREAD = "El código vigente todavía no se ha podido leer.";
const READING = "Leyendo el código vigente…";
const GENERATING = "Generando un código nuevo…";
const BROKEN = /No se pudo cargar. El servidor tuvo un problema/;

(async () => {
  const db = createDatabaseClient(process.env.DATABASE_URL);
  let web;
  try {
    const person = await accounts(db);
    const keeper = await person([["Cuartel (QR)", "EncargadoMaterial"]]);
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
    const stranger = await person([["Compañía ajena (QR)", "Administrador"]]);
    const [other] = stranger.organizations;

    /** An asset in a place of its own. */
    const stored = async (organization, code, data = {}) => {
      const category = await db.category.findFirst({
        where: { organizationId: organization.id, name: "Casco" },
      });
      const place = await db.place.create({
        data: {
          organizationId: organization.id,
          name: `Lugar ${code}`,
          nameKey: `lugar ${code.toLowerCase()}`,
        },
      });
      return db.asset.create({
        data: {
          organizationId: organization.id,
          categoryId: category.id,
          placeId: place.id,
          code,
          codeKey: code.toLowerCase(),
          name: `Activo ${code}`,
          state: "OPERATIVO",
          qrToken: issueQrToken(),
          ...data,
        },
      });
    };
    for (const { id } of [station, other]) await seedStartingCategories(db, id);
    const axe = await stored(station, "QR-01");
    // A baja comes with its day and its reason, and is for good.
    const RETIRED = {
      state: "DE_BAJA",
      decommissionedOn: new Date("2026-01-01T00:00:00.000Z"),
      decommissionReason: "Retirado",
    };
    const retired = await stored(station, "QR-02", RETIRED);
    const second = await stored(station, "QR-03");
    const foreign = await stored(other, "AJENO-01");
    const tokenOf = async ({ id }) =>
      (await db.asset.findUnique({ where: { id } })).qrToken;

    web = await startWeb(db);
    const { origin, asked, quiet, endSessions, newPage } = web;
    const page = await newPage();
    const ui = onPage(() => page, origin);
    const { heading, alerts, says, button, link, at, fits } = ui;
    const home = `/organizaciones/${station.id}`;
    const assetRoute = (asset) => `${home}/activos/${asset.id}`;
    const API = `**/api/v1/organizations/${station.id}/assets/${axe.id}`;
    const scan = (token) => page.goto(`${origin}/q/${token}`);
    const leave = () => button("Cerrar sesión").click();
    const generate = () => button("Generar un código nuevo");
    const confirm = () => button("Sí, generar");
    const generations = () =>
      asked.filter((line) => line.endsWith(`${axe.id}/qr`)).length;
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
    const image = ({ code }) =>
      page.getByRole("img", { name: `Código QR del activo ${code}` });

    /** What the QR on the screen says, as a camera would read it. */
    const decoded = async (asset) => {
      const shot = await image(asset).screenshot();
      const modules = await image(asset).evaluate(
        (svg) => svg.viewBox.baseVal.width,
      );
      const { width, height, data } = await page.evaluate(
        async (source) => {
          const picture = new globalThis.Image();
          picture.src = source;
          await picture.decode();
          const canvas = globalThis.document.createElement("canvas");
          canvas.width = picture.width;
          canvas.height = picture.height;
          const context = canvas.getContext("2d");
          context.drawImage(picture, 0, 0);
          const pixels = context.getImageData(
            0,
            0,
            canvas.width,
            canvas.height,
          );
          return {
            width: pixels.width,
            height: pixels.height,
            data: Array.from(pixels.data),
          };
        },
        `data:image/png;base64,${shot.toString("base64")}`,
      );
      // White all around, four modules wide, as a reader needs.
      const quietZone = Math.floor((width / modules) * 4) - 1;
      for (let y = 0; y < height; y++)
        for (let x = 0; x < width; x++)
          if (
            Math.min(x, y, width - 1 - x, height - 1 - y) < quietZone &&
            data[(y * width + x) * 4] < 250
          )
            assert.fail(`the quiet zone is not white at ${x},${y}`);
      return jsQR(Uint8ClampedArray.from(data), width, height)?.data;
    };
    /** The QR on the screen says the public address and the token, no more. */
    const draws = async (asset) => {
      await image(asset).waitFor();
      // What is read above it, the photos, moves it when it arrives.
      await quiet();
      const token = await tokenOf(asset);
      assert.equal(await decoded(asset), `${origin}/q/${token}`);
    };
    /** The history entry is made to carry a way back no link could set. */
    const forge = async (back) => {
      await page.evaluate((target) => {
        const { history } = globalThis;
        history.replaceState(
          { ...history.state, usr: { back: target, account: null } },
          "",
        );
      }, back);
      await page.reload();
    };

    // Without a session, the scanned address asks to sign in and comes back,
    // leaving no step of the way in the history.
    await page.goto(`${origin}/no/existe`);
    await scan(axe.qrToken);
    await at("/ingresar");
    await ui.signIn(keeper);
    await at(assetRoute(axe));
    await heading(axe.name);
    await draws(axe);
    await fits();
    await page.goBack();
    await at("/no/existe");

    // Signed in, scanning opens the asset at once, in place of the address.
    await scan(axe.qrToken);
    await at(assetRoute(axe));
    await heading(axe.name);
    await page.goBack();
    await at("/no/existe");

    // The code stays after an edit, whose answer does not carry it.
    await page.goto(`${origin}${assetRoute(axe)}`);
    await link("Editar").click();
    await ui.label("Marca").fill("Acme");
    await button("Guardar").click();
    await says("Acme");
    await draws(axe);

    // A code that cannot be opened says one thing, whatever the reason.
    for (const token of [foreign.qrToken, issueQrToken(), "no-es-un-codigo"]) {
      await scan(token);
      await alerts(NOT_FOUND);
      await at(`/q/${token}`);
      await ui.shows(stranger);
      assert.ok(
        !(await page.locator("body").innerText()).includes(foreign.code),
      );
    }
    await link("Volver al inicio").click();
    await at(home);

    // A failure that may pass offers to try again, and keeps the session.
    for (const [reply, message] of [
      [(route) => route.fulfill({ status: 503 }), BROKEN],
      [(route) => route.abort(), /No se pudo conectar con el servidor/],
    ]) {
      await page.route("**/api/v1/qr/*", reply);
      await scan(axe.qrToken);
      await alerts(message);
      await quiet();
      await at(`/q/${axe.qrToken}`);
      await page.unroute("**/api/v1/qr/*");
      await button("Volver a cargar").click();
      await at(assetRoute(axe));
    }

    // Signing out and in again goes where it always has, and a member who only
    // reads sees the code without a way to replace it.
    await leave();
    await at("/ingresar");
    await ui.signIn(viewer);
    await at(home);
    await ui.inside(station.name);
    await page.goto(`${origin}${assetRoute(axe)}`);
    await draws(axe);
    await none(generate());

    // A session that ends on a scanned address: another account that signs in
    // there is not taken to it.
    const unknown = issueQrToken();
    await scan(unknown);
    await alerts(NOT_FOUND);
    await endSessions(viewer);
    await ui.comeBack();
    await at("/ingresar");
    await says(ENDED);
    await ui.signIn(keeper);
    await at(home);
    await ui.inside(station.name);

    // The same account comes back to what it scanned.
    await endSessions(keeper);
    await ui.visit(`/q/${axe.qrToken}`);
    await at("/ingresar");
    await ui.signIn(keeper);
    await at(assetRoute(axe));

    // A link cannot set the way back, and a forged one that leads away from
    // this application is not followed.
    await leave();
    await at("/ingresar");
    await forge(`/q/${axe.qrToken}`);
    await ui.signIn(keeper);
    await at(assetRoute(axe));
    for (const hostile of ["//example.test/q/abc", "/\\example.test"]) {
      await leave();
      await at("/ingresar");
      const code = `/q/${axe.qrToken}`;
      await page.goto(
        `${origin}/ingresar?back=${code}&next=https://example.test#${code}`,
      );
      await forge(hostile);
      await ui.signIn(keeper);
      await at(home);
      await ui.inside(station.name);
    }

    // A decommissioned asset keeps its code and cannot get another.
    await page.goto(`${origin}${assetRoute(retired)}`);
    await draws(retired);
    await none(generate());

    // Replacing a code asks first, and cancelling sends nothing.
    await page.goto(`${origin}${assetRoute(axe)}`);
    const first = await tokenOf(axe);
    await generate().click();
    await says(/dejará de funcionar de inmediato/);
    // The safe answer is the one the keyboard is on.
    await takesFocus(button("Cancelar"));
    await page.keyboard.press("Enter");
    await takesFocus(generate());
    await none(confirm());
    assert.equal(generations(), 0);
    assert.equal(await tokenOf(axe), first);

    // Two clicks send once; the new code is drawn and the old one stops.
    await generate().click();
    await confirm().dblclick();
    await says(GENERATED);
    await takesFocus(page.getByRole("status"));
    await quiet();
    assert.equal(generations(), 1);
    assert.notEqual(await tokenOf(axe), first);
    await draws(axe);
    await fits();
    await scan(first);
    await alerts(NOT_FOUND);
    await scan(await tokenOf(axe));
    await at(assetRoute(axe));

    const ask = async () => {
      await generate().click();
      await confirm().click();
    };
    // While the new code is read, the screen says so, not that it could not be.
    await draws(axe);
    let release;
    const held = new Promise((resolve) => (release = resolve));
    await page.route(API, async (route) => {
      await held;
      await route.continue();
    });
    await ask();
    await says(READING);
    await none(page.getByText(UNREAD), image(axe));
    release();
    await says(GENERATED);
    await draws(axe);
    await page.unroute(API);

    // A question left open does not follow the screen to another asset.
    const open = async (asset) => {
      await link("Volver a Activos").click();
      await link(asset.code).click();
    };
    await open(second);
    await draws(second);
    await open(axe);
    await generate().click();
    await says(/dejará de funcionar de inmediato/);
    // Straight from one asset to the other, as a long press of "back" does.
    await page.evaluate(() => globalThis.history.go(-2));
    await at(assetRoute(second));
    await draws(second);
    await none(confirm());

    // Left while a new code is being made and opened again, the asset neither
    // draws the code about to stop working nor offers to send another.
    await open(axe);
    await draws(axe);
    const replaced = await tokenOf(axe);
    const sentBefore = generations();
    let finish;
    const underWay = new Promise((resolve) => (finish = resolve));
    await page.route(`${API}/qr`, async (route) => {
      await underWay;
      await route.continue();
    });
    await ask();
    await open(axe);
    await says(GENERATING);
    await none(image(axe));
    assert.equal(await generate().isDisabled(), true);
    finish();
    await draws(axe);
    assert.notEqual(await tokenOf(axe), replaced);
    assert.equal(generations(), sentBefore + 1);
    await page.unroute(`${API}/qr`);
    // No answer, and nothing was made: said as unknown, and what the server
    // holds is drawn.
    let before = await tokenOf(axe);
    await page.route(`${API}/qr`, (route) => route.abort());
    await ask();
    await alerts(UNCONFIRMED);
    await takesFocus(generate());
    await draws(axe);
    await none(page.getByText(GENERATED));
    assert.equal(await tokenOf(axe), before);
    await page.unroute(`${API}/qr`);

    // Made, but the answer is lost, and then the asset cannot be read: the old
    // code is not drawn. The same when the answer arrives.
    for (const [reply, message] of [
      [
        async (route) => {
          await route.fetch();
          await route.abort();
        },
        () => alerts(UNCONFIRMED),
      ],
      [(route) => route.continue(), () => says(GENERATED)],
    ]) {
      await draws(axe);
      before = await tokenOf(axe);
      await page.route(`${API}/qr`, reply);
      await page.route(API, (route) => route.fulfill({ status: 500 }));
      await ask();
      await message();
      await alerts(BROKEN);
      await says(UNREAD);
      await none(image(axe));
      assert.notEqual(await tokenOf(axe), before);
      await page.unroute(API);
      await page.unroute(`${API}/qr`);
      await button("Volver a cargar").click();
      await draws(axe);
    }

    // A refusal says why, and leaves the code as it was. The asset retired
    // meanwhile stays so, so it is one of its own.
    const doomed = await stored(station, "QR-04");
    await open(doomed);
    await draws(doomed);
    const doomedBefore = await tokenOf(doomed);
    await quiet();
    await db.asset.update({ where: { id: doomed.id }, data: RETIRED });
    await ask();
    await alerts("No se generó un código nuevo: el activo está dado de baja.");
    await generate().waitFor({ state: "detached" });
    await draws(doomed);
    assert.equal(await tokenOf(doomed), doomedBefore);

    await open(axe);
    await draws(axe);
    before = await tokenOf(axe);
    await generate().waitFor();
    await quiet();
    await db.user.update({
      where: {
        organizationId_accountId: {
          organizationId: station.id,
          accountId: keeper.id,
        },
      },
      data: { role: "Consulta" },
    });
    await ask();
    await alerts(/No se generó un código nuevo: su cuenta no tiene permiso/);
    await generate().waitFor({ state: "detached" });
    await draws(axe);
    assert.equal(await tokenOf(axe), before);

    // Another window signs out while the question is open: nothing is sent.
    await db.user.update({
      where: {
        organizationId_accountId: {
          organizationId: station.id,
          accountId: keeper.id,
        },
      },
      data: { role: "EncargadoMaterial" },
    });
    await page.reload();
    await generate().click();
    await quiet();
    const elsewhere = await newPage();
    await elsewhere.goto(`${origin}${home}`);
    await onPage(() => elsewhere, origin)
      .button("Cerrar sesión")
      .click();
    await elsewhere.waitForURL(`${origin}/ingresar`);
    const sent = generations();
    await confirm().click();
    await at("/ingresar");
    assert.equal(generations(), sent);
    assert.equal(await tokenOf(axe), before);

    await ui.keepsNothing();
    assert.deepEqual(web.problems, []);
    console.log("PASS the QR codes in Chromium");
    process.exitCode = 0;
  } finally {
    await web?.close();
    await db.$disconnect();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
