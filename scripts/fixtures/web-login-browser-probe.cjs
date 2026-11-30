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
const fs = require("node:fs");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const { setTimeout: delay } = require("node:timers/promises");
const { pathToFileURL, URL } = require("node:url");
const { chromium } = require("playwright");
const root = process.env.RUNTIME_DIR;
const { createApp } = require(path.join(root, "app.js"));
const { createDatabaseClient } = require(path.join(root, "common/database.js"));
const { hashPassword } = require(
  path.join(root, "modules/identidad/infraestructura/password.js"),
);

const web = path.resolve(__dirname, "../../apps/web");
const PASSWORD = "contraseña segura";
const WRONG = "El correo o la contraseña no son correctos.";
const UNREACHABLE = /No se pudo conectar con el servidor/;
const BROKEN = /El servidor tuvo un problema/;
const ENDED = "Su sesión terminó. Ingrese nuevamente.";

const freePort = () =>
  new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once("error", reject);
    server.listen(0, "localhost", () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });

/** An account with that password, member of each organization with a role. */
async function person(db, passwordHash, memberships) {
  const account = await db.account.create({
    data: {
      emailCanonical: `persona.de.nombre.bastante.largo.${randomUUID()}@example.test`,
      passwordHash,
    },
  });
  const organizations = [];
  for (const [name, role] of memberships) {
    const organization = await db.organization.create({ data: { name } });
    await db.user.create({
      data: {
        organizationId: organization.id,
        accountId: account.id,
        role,
      },
    });
    organizations.push(organization);
  }
  return { id: account.id, email: account.emailCanonical, organizations };
}

(async () => {
  const db = createDatabaseClient(process.env.DATABASE_URL);
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "fireguard-web-"));
  let app;
  let vite;
  let browser;
  try {
    const passwordHash = await hashPassword(PASSWORD);
    // A name without a place to break, as long as the API allows.
    const longName = `Compañía${"x".repeat(92)}`;
    const one = await person(db, passwordHash, [
      [longName, "EncargadoMaterial"],
    ]);
    const several = await person(db, passwordHash, [
      ["Álamo (web)", "Administrador"],
      ["Zorzal (web)", "Consulta"],
    ]);
    const none = await person(db, passwordHash, []);
    const [home] = one.organizations;
    const [alamo, zorzal] = several.organizations;
    const sessions = (who) =>
      db.session.count({ where: { accountId: who.id } });

    // Any HTTPS address enables login; the real one is known once Vite listens,
    // and the API reads it again on every request.
    process.env.APP_PUBLIC_URL = "https://localhost/";
    app = await createApp();
    await app.listen(0, "127.0.0.1");
    process.env.API_PROXY_TARGET = `http://127.0.0.1:${app.getHttpServer().address().port}`;

    const { createServer } = await import(
      pathToFileURL(path.join(web, "node_modules/vite/dist/node/index.js")).href
    );
    const port = await freePort();
    vite = await createServer({
      root: web,
      configFile: path.join(web, "vite.config.ts"),
      // Its cache, certificate included, stays out of the worktree.
      cacheDir: path.join(scratch, "vite"),
      server: { port },
      logLevel: "silent",
    });
    await vite.listen();
    const origin = `https://localhost:${port}`;
    process.env.APP_PUBLIC_URL = `${origin}/`;

    browser = await chromium.launch({
      args: ["--no-sandbox", "--disable-dev-shm-usage", "--no-proxy-server"],
    });
    const context = await browser.newContext({
      ignoreHTTPSErrors: true,
      viewport: { width: 360, height: 740 },
    });
    context.setDefaultTimeout(10000);
    const problems = [];
    const asked = [];
    const pending = new Set();
    context.on("request", (request) => {
      const { pathname } = new URL(request.url());
      asked.push(`${request.method()} ${pathname}`);
      if (pathname.startsWith("/api/")) pending.add(request);
    });
    for (const event of ["requestfinished", "requestfailed"])
      context.on(event, (request) => pending.delete(request));
    /** Until the page has stopped asking the API. */
    const quiet = async () => {
      for (let calm = 0; calm < 5;) {
        await delay(50);
        calm = pending.size ? 0 : calm + 1;
      }
    };
    /** The server ends every session of the account, behind the page's back. */
    const endSessions = async (who) => {
      await quiet();
      await db.session.deleteMany({ where: { accountId: who.id } });
    };
    const logins = () =>
      asked.filter((line) => line === "POST /api/v1/login").length;
    const newPage = async () => {
      const page = await context.newPage();
      page.on("pageerror", (error) => problems.push(error.message));
      return page;
    };
    let page = await newPage();

    const heading = (name) =>
      page.getByRole("heading", { level: 1, name }).waitFor();
    const alerts = (text) =>
      page.getByRole("alert").filter({ hasText: text }).waitFor();
    const says = (text) => page.getByText(text).waitFor();
    const email = () => page.getByLabel("Correo electrónico");
    const password = () => page.getByLabel("Contraseña", { exact: true });
    const enter = () => page.getByRole("button", { name: "Ingresar" });
    const leave = () => page.getByRole("button", { name: "Cerrar sesión" });
    const retry = () => page.getByRole("button", { name: "Reintentar" });
    const at = (route) => page.waitForURL(`${origin}${route}`);
    const signIn = async (who, value = PASSWORD) => {
      await email().fill(who.email ?? who);
      await password().fill(value);
      await password().press("Enter");
    };
    /** Nothing about these accounts is on the page. */
    const shows = async (...accounts) => {
      const text = await page.locator("body").innerText();
      for (const who of accounts)
        for (const secret of [
          who.email,
          ...who.organizations.map(({ name }) => name),
        ])
          assert.ok(!text.includes(secret), `${page.url()} shows ${secret}`);
    };
    const fits = async () =>
      assert.ok(
        await page.evaluate(
          () =>
            globalThis.document.documentElement.scrollWidth <=
            globalThis.innerWidth,
        ),
        `${page.url()} scrolls sideways`,
      );
    /** Move within the page, as a link would. */
    const visit = (route) =>
      page.evaluate((target) => {
        globalThis.history.pushState({}, "", target);
        globalThis.dispatchEvent(new globalThis.PopStateEvent("popstate"));
      }, route);
    const comeBack = () =>
      page.evaluate(() =>
        globalThis.dispatchEvent(new globalThis.Event("visibilitychange")),
      );
    /** Nothing about a session is left where a script can read it. */
    const keepsNothing = async () => {
      assert.deepEqual(
        await page.evaluate(() => [
          globalThis.localStorage.length,
          globalThis.sessionStorage.length,
          globalThis.document.cookie,
        ]),
        [0, 0, ""],
      );
    };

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
    await heading(home.name);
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
    await heading(home.name);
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
    await heading(home.name);
    await page.goto(`${origin}/no/existe`);
    await heading("Página no encontrada");
    await page.getByRole("link", { name: "Volver al inicio" }).click();
    await heading(home.name);

    // Closing the session ends it on the server, and going back to the screens
    // it showed, still in this page's history, shows nothing of them.
    await visit(`/organizaciones/${alamo.id}`);
    await visit(`/organizaciones/${home.id}`);
    await heading(home.name);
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
    await heading(zorzal.name);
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
    await heading(home.name);
    await endSessions(one);
    await leave().click();
    await at("/ingresar");
    await heading("Ingresar a FireGuard360");
    assert.equal(await page.getByRole("alert").count(), 0);

    // The server cannot reach its sessions: closing must not be reported done.
    await signIn(one);
    await heading(home.name);
    await quiet();
    await db.$executeRawUnsafe('ALTER TABLE "Session" RENAME TO "SessionAway"');
    try {
      await leave().click();
      await alerts(/No se pudo cerrar la sesión/);
      await heading(home.name);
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
    await heading(home.name);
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
    await heading(home.name);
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
    await app.close();
    app = undefined;
    await signIn(one);
    await alerts(UNREACHABLE);
    await page.goto(origin);
    await alerts(UNREACHABLE);
    await retry().waitFor();

    assert.deepEqual(problems, []);
    console.log("PASS signing in, choosing and signing out in Chromium");
    process.exitCode = 0;
  } finally {
    await browser?.close();
    await vite?.close();
    await app?.close();
    await db.$disconnect();
    fs.rmSync(scratch, { recursive: true, force: true });
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
