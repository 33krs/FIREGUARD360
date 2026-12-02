if (process.env.FIREGUARD_TEST_ISOLATED !== "1") {
  throw new Error("An explicitly isolated test database is required");
}
// Fail unless the last line is reached: an event loop that empties early would
// otherwise exit as a success.
process.exitCode = 1;
// How an asset ends, end to end: a baja with its day and reason, and the
// deletion of one registered by mistake. The real API, the real Vite dev server
// and Chromium.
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

const LATER = "La fecha no puede ser posterior a hoy.";
const EARLIER = "La fecha no puede ser anterior a la adquisición (01-03-2020).";
const NO_REASON = "Escriba el motivo de la baja.";
const TOO_LONG = "Use hasta 500 caracteres.";
const CHECK = "No se registró la baja. Revise los campos marcados.";
const RECORDED = "Se registró la baja del activo.";
const UNCONFIRMED_BAJA = /^No se pudo confirmar que se registró la baja\./;
const UNCONFIRMED_DELETION = /^No se pudo confirmar que se eliminó el activo\./;
const ALREADY = "No se registró la baja: el activo ya está dado de baja.";
const SECTION = "Dar de baja o eliminar";
const REASON = "Dañada en el incendio\nSegunda línea";

(async () => {
  const db = createDatabaseClient(process.env.DATABASE_URL);
  let web;
  try {
    const person = await accounts(db);
    const keeper = await person([
      ["Cuartel (fin de activo)", "EncargadoMaterial"],
    ]);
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
    const category = await db.category.findFirstOrThrow({
      where: { organizationId: station.id, name: "Casco" },
    });
    const place = await db.place.create({
      data: {
        organizationId: station.id,
        name: "Bodega",
        nameKey: "bodega",
      },
    });
    const stored = (code, data = {}) =>
      db.asset.create({
        data: {
          organizationId: station.id,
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
    // Bought on a known day, so that a baja cannot come before it.
    const bought = await stored("FIN-01", {
      acquisitionDate: new Date("2020-03-01T00:00:00.000Z"),
    });
    const failing = await stored("FIN-02");
    const mistaken = await stored("FIN-03");
    const stays = await stored("FIN-04");
    const slow = await stored("FIN-05");
    const retired = await stored("FIN-06", {
      state: "DE_BAJA",
      decommissionedOn: new Date("2026-01-01T00:00:00.000Z"),
      decommissionReason: "Retirado por antigüedad",
    });
    const row = (asset) =>
      db.asset.findUniqueOrThrow({ where: { id: asset.id } });

    web = await startWeb(db);
    const { origin, quiet, newPage } = web;
    const page = await newPage();
    const ui = onPage(() => page, origin);
    const { alerts, says, label, button, link, at, fits } = ui;
    const home = `/organizaciones/${station.id}`;
    const routeOf = (asset) => `${home}/activos/${asset.id}`;
    const API = (asset) =>
      `**/api/v1/organizations/${station.id}/assets/${asset.id}`;

    // What is sent to change an asset, by what it is and where.
    const sent = [];
    page.on("request", (request) => {
      if (request.method() === "GET") return;
      const { pathname } = new URL(request.url());
      const [, asset] = pathname.split("/assets/");
      if (asset) sent.push(`${request.method()} ${asset}`);
    });
    const sentFor = (asset) => sent.filter((line) => line.includes(asset.id));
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
    const exactly = (text) => page.getByText(text, { exact: true });
    const open = async (asset) => {
      await page.goto(`${origin}${routeOf(asset)}`);
      await ui.heading(asset.name);
      await quiet();
    };
    /**
     * Holds what is sent with that method to that address until the function
     * returned is called. Whatever else goes there is let through.
     */
    const hold = async (url, method, settle = true) => {
      let release;
      const held = new Promise((resolve) => (release = resolve));
      const handler = async (intercepted) => {
        if (intercepted.request().method() !== method)
          return intercepted.fallback();
        await held;
        return intercepted.continue();
      };
      await page.route(url, handler);
      return async () => {
        release();
        if (settle) await quiet();
        await page.unroute(url, handler);
      };
    };
    // The button that sends stays under the keyboard while it is sending, so
    // a second click on it is possible and must send nothing.
    const again = (locator) => locator.click({ force: true });
    const baja = () => button("Dar de baja");
    const delete_ = () => button("Eliminar");
    const day = label("Fecha de la baja");
    const reason = label("Motivo");
    // The days on the clock of the browser, which is the one the form uses.
    const clock = (daysAgo) =>
      page.evaluate((back) => {
        const date = new Date();
        date.setDate(date.getDate() - back);
        const pad = (number) => String(number).padStart(2, "0");
        return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
      }, daysAgo);

    // --- Someone who only reads is not offered either, nor is anything sent.
    await page.goto(`${origin}${home}`);
    await at("/ingresar");
    await ui.signIn(viewer);
    await ui.inside(station.name);
    await open(bought);
    await none(exactly(SECTION), baja(), delete_());
    await button("Cerrar sesión").click();
    await at("/ingresar");

    // --- A baja already made says when and why, and offers nothing more.
    await page.goto(`${origin}${home}`);
    await ui.signIn(keeper);
    await ui.inside(station.name);
    await open(retired);
    await exactly("De baja").first().waitFor();
    await says("Este activo está dado de baja y ya no se puede editar.");
    await exactly("01-01-2026").waitFor();
    await exactly("Retirado por antigüedad").waitFor();
    await none(exactly(SECTION), baja(), delete_(), link("Editar"));

    // --- A baja asks first, and cancelling sends nothing and gives the focus back.
    await open(bought);
    await exactly(SECTION).waitFor();
    await baja().click();
    await says("La baja es definitiva");
    await takesFocus(day);
    const today = await clock(0);
    assert.equal(await day.inputValue(), today);
    assert.equal(await day.getAttribute("max"), today);
    // Not before it was bought; without that day, any the calendar holds.
    assert.equal(await day.getAttribute("min"), "2020-03-01");
    await button("Cancelar").click();
    await takesFocus(baja());
    await none(label("Motivo"), button("Cancelar"));
    assert.deepEqual(sentFor(bought), []);

    // --- What is wrong is said on the field and sends nothing; the first field
    // at fault has the focus.
    await baja().click();
    await button("Dar de baja").last().click();
    await says(NO_REASON);
    await alerts(CHECK);
    await takesFocus(reason);
    assert.equal(await reason.getAttribute("aria-invalid"), "true");
    await day.fill("2999-01-01");
    await button("Dar de baja").last().click();
    await says(LATER);
    await says(NO_REASON);
    await takesFocus(day);
    await day.fill("2020-02-29");
    await reason.fill("x".repeat(501));
    await button("Dar de baja").last().click();
    await says(EARLIER);
    await says(TOO_LONG);
    await reason.fill("​");
    await button("Dar de baja").last().click();
    await says("Escriba un motivo que se pueda leer.");
    await reason.fill("a\u0000b");
    await button("Dar de baja").last().click();
    await says("Quite los caracteres que no se pueden guardar.");
    await fits();
    assert.deepEqual(sentFor(bought), []);
    assert.equal((await row(bought)).state, "OPERATIVO");

    // --- Two clicks send once; the asset shows its baja and is not offered more.
    const yesterday = await clock(1);
    await day.fill(yesterday);
    await reason.fill(REASON);
    const release_ = await hold(`${API(bought)}/decommission`, "POST", false);
    // Both in one task, before the screen can show that it is sending.
    await page
      .getByRole("form", { name: "Dar de baja este activo" })
      .evaluate((form) => {
        form.requestSubmit();
        form.requestSubmit();
      });
    await says("Registrando…");
    await again(button("Registrando…"));
    // The asset is read again after the baja; while it is, the form is still
    // there and cannot be sent again, nor closed as if nothing had happened.
    const releaseReading = await hold(API(bought), "GET");
    await release_();
    await says(RECORDED);
    assert.equal(await button("Baja registrada").isDisabled(), true);
    assert.equal(await button("Cancelar").isDisabled(), true);
    await releaseReading();
    await takesFocus(page.getByRole("status"));
    await quiet();
    assert.deepEqual(sentFor(bought), [`POST ${bought.id}/decommission`]);
    await exactly("De baja").first().waitFor();
    await exactly(yesterday.split("-").reverse().join("-")).waitFor();
    assert.equal(
      await page
        .locator("dd")
        .filter({ hasText: "Dañada en el incendio" })
        .innerText(),
      REASON,
    );
    await none(exactly(SECTION), baja(), delete_(), link("Editar"));
    await fits();
    const stored_ = await row(bought);
    assert.equal(stored_.state, "DE_BAJA");
    assert.equal(
      stored_.decommissionedOn.toISOString().slice(0, 10),
      yesterday,
    );
    assert.equal(stored_.decommissionReason, REASON);
    // The list leaves it out, unless a baja is what is asked for.
    await page.goto(`${origin}${home}`);
    await ui.heading("Activos");
    await link(failing.code).waitFor();
    await none(link(bought.code));
    await page.goto(`${origin}${home}?estado=de-baja`);
    await link(bought.code).waitFor();

    // --- A baja the server did not confirm is said, keeps what was typed and can
    // be sent again.
    await open(failing);
    await baja().click();
    await day.fill(yesterday);
    await reason.fill("Se perdió en el traslado");
    for (const [answer, message] of [
      [
        (intercepted) =>
          intercepted.fulfill({
            status: 500,
            contentType: "application/json",
            body: JSON.stringify({ statusCode: 500, message: "Internal" }),
          }),
        UNCONFIRMED_BAJA,
      ],
      [(intercepted) => intercepted.abort(), UNCONFIRMED_BAJA],
      [
        (intercepted) =>
          intercepted.fulfill({
            status: 409,
            contentType: "application/json",
            body: JSON.stringify({
              statusCode: 409,
              message: "The asset is already decommissioned",
            }),
          }),
        ALREADY,
      ],
    ]) {
      await page.route(`${API(failing)}/decommission`, answer);
      await button("Dar de baja").last().click();
      await alerts(message);
      await page.unroute(`${API(failing)}/decommission`, answer);
      assert.equal(await reason.inputValue(), "Se perdió en el traslado");
      assert.equal(await day.inputValue(), yesterday);
      assert.equal(await button("Dar de baja").last().isDisabled(), false);
      assert.equal((await row(failing)).state, "OPERATIVO");
    }
    await button("Cancelar").click();
    await takesFocus(baja());

    // --- A deletion asks first, with the safe answer under the keyboard.
    await open(mistaken);
    await delete_().click();
    await says(`¿Eliminar el activo ${mistaken.code}?`);
    await takesFocus(button("Cancelar"));
    await page.keyboard.press("Enter");
    await takesFocus(delete_());
    assert.deepEqual(sentFor(mistaken), []);
    await none(button("Sí, eliminar"));
    // Two clicks send once, and what follows is the list without it.
    await delete_().click();
    const releaseDeletion = await hold(API(mistaken), "DELETE");
    await button("Sí, eliminar").evaluate((confirm) => {
      confirm.click();
      confirm.click();
    });
    await says("Eliminando…");
    await again(button("Eliminando…"));
    await releaseDeletion();
    await says(`Se eliminó el activo ${mistaken.code}.`);
    // The list says how many there are, too: the notice is the one with focus.
    await takesFocus(
      page.getByRole("status").filter({ hasText: "Se eliminó el activo" }),
    );
    await at(home);
    await quiet();
    assert.deepEqual(sentFor(mistaken), [`DELETE ${mistaken.id}`]);
    await link(failing.code).waitFor();
    await none(link(mistaken.code));
    assert.notEqual((await row(mistaken)).deletedAt, null);
    await page.goto(`${origin}${routeOf(mistaken)}`);
    await says("No se encontró el activo.");

    // --- A deletion the server did not confirm is said, and nothing changes.
    await open(stays);
    await delete_().click();
    // Only the deletion: the asset is read at the same address.
    const refuse = (intercepted) =>
      intercepted.request().method() === "DELETE"
        ? intercepted.abort()
        : intercepted.fallback();
    await page.route(API(stays), refuse);
    await button("Sí, eliminar").click();
    await alerts(UNCONFIRMED_DELETION);
    await page.unroute(API(stays), refuse);
    assert.equal(await button("Sí, eliminar").isDisabled(), false);
    assert.equal((await row(stays)).deletedAt, null);
    await button("Cancelar").click();
    await takesFocus(delete_());

    // --- Left while a baja is being sent and opened again, the asset neither
    // offers to send another nor leads anywhere when the answer comes.
    await open(slow);
    await baja().click();
    await day.fill(yesterday);
    await reason.fill("Retirado mientras se probaba");
    const releaseSlow = await hold(`${API(slow)}/decommission`, "POST");
    await button("Dar de baja").last().click();
    await says("Registrando…");
    await link("Volver a Activos").click();
    await link(slow.code).click();
    await ui.heading(slow.name);
    assert.equal(await baja().isDisabled(), true);
    assert.equal(await delete_().isDisabled(), true);
    await releaseSlow();
    await exactly("De baja").first().waitFor();
    assert.deepEqual(sentFor(slow), [`POST ${slow.id}/decommission`]);
    assert.equal((await row(slow)).state, "DE_BAJA");
    await none(page.getByText(RECORDED), exactly(SECTION));

    await ui.keepsNothing();
    assert.deepEqual(web.problems, []);
    console.log("PASS the end of an asset in Chromium");
    process.exitCode = 0;
  } finally {
    await web?.close();
    await db.$disconnect();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
