if (process.env.FIREGUARD_TEST_ISOLATED !== "1") {
  throw new Error("An explicitly isolated test database is required");
}
// Fail unless the last line is reached: an event loop that empties early would
// otherwise exit as a success.
process.exitCode = 1;
// The whole way in and out of the web: the real API, the real Vite dev server
// with its HTTPS and proxy, and Chromium. The owner's connection prepares and
// inspects; the API connects as the user row-level security restricts.
const console = require("node:console");
const assert = require("node:assert/strict");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const { setTimeout: delay } = require("node:timers/promises");
const { accounts, onPage, startWeb } = require("./web-harness.cjs");
const root = process.env.RUNTIME_DIR;
const { createDatabaseClient } = require(path.join(root, "common/database.js"));

const WRONG = "El correo o la contraseña no son correctos.";
const UNREACHABLE = /No se pudo conectar con el servidor/;
const BROKEN = /El servidor tuvo un problema/;
const ENDED = "Su sesión terminó. Ingrese nuevamente.";

(async () => {
  const db = createDatabaseClient(process.env.DATABASE_URL);
  let web;
  try {
    const person = await accounts(db);
    // A name without a place to break, as long as the API allows.
    const longName = `Compañía${"x".repeat(92)}`;
    const one = await person([[longName, "EncargadoMaterial"]]);
    const several = await person([
      ["Álamo (web)", "Administrador"],
      ["Zorzal (web)", "Consulta"],
    ]);
    const none = await person([]);
    const [home] = one.organizations;
    const [alamo, zorzal] = several.organizations;
    const sessions = (who) =>
      db.session.count({ where: { accountId: who.id } });

    web = await startWeb(db);
    const { origin, context, asked, quiet, endSessions, newPage } = web;
    const logins = () =>
      asked.filter((line) => line === "POST /api/v1/login").length;
    let page = await newPage();
    const {
      heading,
      alerts,
      says,
      label,
      button,
      at,
      signIn,
      inside,
      shows,
      fits,
      visit,
      comeBack,
      keepsNothing,
    } = onPage(() => page, origin);
    const email = () => label("Correo electrónico");
    const password = () => label("Contraseña");
    const enter = () => button("Ingresar");
    const leave = () => button("Cerrar sesión");
    const retry = () => button("Reintentar");

    // Without a session, the way in. The form is checked before it is sent and
    // is usable with the keyboard alone.
    await page.goto(origin);
    await at("/ingresar");
    await heading("Ingresar a FireGuard360");
    await fits();
    await enter().click();
    await alerts("Escriba su correo y su contraseña.");
    assert.equal(logins(), 0);
    await email().focus();
    await page.keyboard.type(one.email);
    await page.keyboard.press("Tab");
    await page.keyboard.type("no es esta");
    await page.keyboard.press("Tab");
    assert.ok(
      await enter().evaluate((button) => button.matches(":focus-visible")),
    );
    await page.keyboard.press("Enter");
    await alerts(WRONG);
    assert.equal(await sessions(one), 0);
    // What was typed is still there to correct.
    assert.equal(await email().inputValue(), one.email);

    // One organization opens directly.
    await signIn(one);
    await at(`/organizaciones/${home.id}`);
    await inside(home.name);
    await says("Encargado de material");
    await says(one.email);
    await fits();
    await keepsNothing();
    const [cookie] = await context.cookies();
    assert.deepEqual(
      [cookie.name, cookie.httpOnly, cookie.secure],
      ["session", true, true],
    );
    // The session outlives the page.
    await page.reload();
    await inside(home.name);
    // Signed in, the way in leads back inside.
    await page.goto(`${origin}/ingresar`);
    await at(`/organizaciones/${home.id}`);

    // An organization the account cannot see, whether it exists or not.
    for (const id of [alamo.id, randomUUID(), "no-es-un-identificador"]) {
      await page.goto(`${origin}/organizaciones/${id}`);
      await alerts("Su cuenta no tiene acceso a esta organización.");
      await shows(several);
      await leave().waitFor();
    }
    await page.getByRole("link", { name: "Ver sus organizaciones" }).click();
    await at(`/organizaciones/${home.id}`);
    // The address ignores case, as the API does.
    await page.goto(`${origin}/organizaciones/${home.id.toUpperCase()}`);
    await inside(home.name);
    await page.goto(`${origin}/no/existe`);
    await heading("Página no encontrada");
    await page.getByRole("link", { name: "Volver al inicio" }).click();
    await inside(home.name);

    // Closing the session ends it on the server, and going back to the screens
    // it showed, still in this page's history, shows nothing of them.
    await visit(`/organizaciones/${alamo.id}`);
    await visit(`/organizaciones/${home.id}`);
    await inside(home.name);
    await leave().click();
    await at("/ingresar");
    await heading("Ingresar a FireGuard360");
    assert.equal(await sessions(one), 0);
    assert.deepEqual(await context.cookies(), []);
    assert.equal(await page.getByText(ENDED).count(), 0);
    for (let step = 0; step < 2; step++) {
      await page.goBack();
      await at("/ingresar");
      await heading("Ingresar a FireGuard360");
      await shows(one);
    }

    // A second account in the same page, never reloaded, sees nothing of the
    // first.
    await signIn(several);
    await at("/organizaciones");
    await heading("Elija una organización");
    await shows(one);
    await fits();
    await visit(`/organizaciones/${home.id}`);
    await alerts("Su cuenta no tiene acceso a esta organización.");
    await shows(one);
    await page.goBack();

    // Several organizations: the choice, and its address.
    await page.getByRole("link", { name: /Zorzal/ }).click();
    await at(`/organizaciones/${zorzal.id}`);
    await inside(zorzal.name);
    await says("Consulta");
    await says(several.email);
    await page.goBack();
    await page.getByRole("link", { name: /Álamo/ }).click();
    await at(`/organizaciones/${alamo.id}`);
    await says("Administrador");

    // The server can end a session at any time: moving to a page finds out.
    await endSessions(several);
    await page.goBack();
    await at("/ingresar");
    await says(ENDED);
    await shows(several);
    await page.goForward();
    await at("/ingresar");
    await shows(several);

    // So does coming back to the tab.
    await signIn(several);
    await heading("Elija una organización");
    assert.equal(await page.getByText(ENDED).count(), 0);
    await endSessions(several);
    await comeBack();
    await at("/ingresar");
    await says(ENDED);
    await shows(several);

    // And closing a session the server no longer has is simply closed.
    await signIn(one);
    await inside(home.name);
    await endSessions(one);
    await leave().click();
    await at("/ingresar");
    await heading("Ingresar a FireGuard360");
    assert.equal(await page.getByRole("alert").count(), 0);

    // The server cannot reach its sessions: closing must not be reported done.
    await signIn(one);
    await inside(home.name);
    await quiet();
    await db.$executeRawUnsafe('ALTER TABLE "Session" RENAME TO "SessionAway"');
    try {
      await leave().click();
      await alerts(/No se pudo cerrar la sesión/);
      await inside(home.name);
    } finally {
      await db.$executeRawUnsafe(
        'ALTER TABLE "SessionAway" RENAME TO "Session"',
      );
    }
    assert.equal(await sessions(one), 1);
    await leave().click();
    await at("/ingresar");

    // Offline, asking about the session fails at once and says so, and a
    // failure is not retried behind the message.
    await signIn(one);
    await inside(home.name);
    await quiet();
    await context.setOffline(true);
    await comeBack();
    await alerts(/No se pudo comprobar su sesión.*No se pudo conectar/);
    await context.setOffline(false);
    await retry().click();
    await retry().waitFor({ state: "detached" });
    await quiet();
    await page.route("**/api/v1/session", (route) =>
      route.fulfill({ status: 500 }),
    );
    const reads = () =>
      asked.filter((line) => line === "GET /api/v1/session").length;
    const readsBefore = reads();
    await comeBack();
    await alerts(/No se pudo comprobar su sesión/);
    await delay(1500);
    assert.equal(reads(), readsBefore + 1);
    await page.unroute("**/api/v1/session");
    await leave().click();
    await at("/ingresar");

    // Without organizations, a clear message and the way out.
    await signIn(none);
    await at("/organizaciones");
    await heading("Sin organizaciones");
    await says(/no pertenece a ninguna organización/);
    await says(none.email);
    await shows(one, several);
    await fits();
    await leave().click();
    await at("/ingresar");

    // Another tab changes the account: this one drops the former on return.
    await signIn(one);
    await inside(home.name);
    const first = page;
    page = await newPage();
    await page.goto(origin);
    await leave().click();
    await at("/ingresar");
    await signIn(none);
    await heading("Sin organizaciones");
    await page.close();
    page = first;
    await comeBack();
    await alerts("Su cuenta no tiene acceso a esta organización.");
    await says(none.email);
    await shows(one);

    // A page restored from the back/forward cache starts again.
    await page.evaluate(() => (globalThis.restored = true));
    await Promise.all([
      page.waitForEvent("load"),
      page.evaluate(() =>
        globalThis.dispatchEvent(
          new globalThis.PageTransitionEvent("pageshow", { persisted: true }),
        ),
      ),
    ]);
    assert.equal(await page.evaluate(() => globalThis.restored), undefined);
    await alerts("Su cuenta no tiene acceso a esta organización.");

    // A server that answers badly while the app is in use is said, never
    // hidden, and what was asked can be asked again. Wait for every read of the
    // load, or the next one joins it and never reaches the broken route.
    await page.goto(origin, { waitUntil: "networkidle" });
    await heading("Sin organizaciones");
    const SESSION = "**/api/v1/session";
    await page.route(SESSION, (route) => route.fulfill({ status: 500 }));
    await comeBack();
    await alerts(/No se pudo comprobar su sesión.*tuvo un problema/);
    await says(none.email);
    await page.unroute(SESSION);
    await retry().click();
    await retry().waitFor({ state: "detached" });
    await page.route("**/api/v1/logout", (route) =>
      route.fulfill({ status: 500 }),
    );
    await leave().click();
    await alerts(/No se pudo cerrar la sesión.*tuvo un problema/);
    await heading("Sin organizaciones");
    assert.equal(await sessions(none), 1);
    await page.unroute("**/api/v1/logout");

    // And before anything can be shown.
    for (const [reply, message] of [
      [(route) => route.fulfill({ status: 500 }), BROKEN],
      [
        (route) => route.fulfill({ contentType: "text/html", body: "<p></p>" }),
        BROKEN,
      ],
      [(route) => route.abort(), UNREACHABLE],
    ]) {
      await page.route(SESSION, reply);
      await page.reload();
      await alerts(message);
      await page.unroute(SESSION);
      await retry().click();
      await heading("Sin organizaciones");
    }
    await leave().click();
    await at("/ingresar");

    // The login says the same. While it waits it says so and sends nothing
    // more, and an offline browser does not wait forever.
    let release;
    const held = new Promise((resolve) => (release = resolve));
    await page.route("**/api/v1/login", async (route) => {
      await held;
      await route.fulfill({ status: 500 });
    });
    const before = logins();
    await signIn(one);
    await page.getByRole("button", { name: "Ingresando…" }).waitFor();
    await password().press("Enter");
    await password().press("Enter");
    release();
    await alerts(BROKEN);
    assert.equal(logins(), before + 1);
    await page.unroute("**/api/v1/login");
    await context.setOffline(true);
    await signIn(one);
    await alerts(UNREACHABLE);
    await context.setOffline(false);

    // The invitation page is the API's, through the same proxy.
    const invitation = await newPage();
    await invitation.goto(`${origin}/invitacion`);
    await invitation
      .getByRole("status")
      .filter({ hasText: "El enlace no es válido." })
      .waitFor();
    await invitation.close();

    // Too many attempts, from the API itself.
    const stranger = `${randomUUID()}@example.test`;
    for (let attempt = 0; attempt < 12; attempt++) {
      const answered = page.waitForResponse("**/api/v1/login");
      await signIn(stranger, "no es esta");
      if ((await answered).status() === 429) break;
    }
    await alerts(
      "Demasiados intentos. Espere unos minutos e inténtelo de nuevo.",
    );

    // The API down: the proxy answers for it, and the web says so.
    await web.stopApi();
    await signIn(one);
    await alerts(UNREACHABLE);
    await page.goto(origin);
    await alerts(UNREACHABLE);
    await retry().waitFor();

    assert.deepEqual(web.problems, []);
    console.log("PASS signing in, choosing and signing out in Chromium");
    process.exitCode = 0;
  } finally {
    await web?.close();
    await db.$disconnect();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
