// What the browser probes of the web share: the real API, the real Vite dev
// server with its HTTPS and proxy, and Chromium at the width of a phone. The
// owner's connection prepares and inspects; the API connects as the user
// row-level security restricts.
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
const { hashPassword } = require(
  path.join(root, "modules/identidad/infraestructura/password.js"),
);

const web = path.resolve(__dirname, "../../apps/web");
const PASSWORD = "contraseña segura";

// The API counts the days of maintenance in Santiago. Where the machine is in
// UTC, as in CI, the probes would be a day ahead every evening. Chromium takes
// the zone of the process that launches it.
process.env.TZ = "America/Santiago";

const freePort = () =>
  new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once("error", reject);
    server.listen(0, "localhost", () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });

/** Makes accounts with that password, member of each organization as said. */
async function accounts(db) {
  const passwordHash = await hashPassword(PASSWORD);
  return async (memberships) => {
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
  };
}

/**
 * The web in a browser: the API, the web's server and Chromium, with what the
 * probes ask of them. `options` go to the browser context and `args` to the
 * browser. Call `close` at the end, and check that no page threw: `problems`
 * stays empty.
 */
async function startWeb(db, options, args = []) {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "fireguard-web-"));
  let app;
  let vite;
  let browser;
  const close = async () => {
    await browser?.close();
    await vite?.close();
    await app?.close();
    fs.rmSync(scratch, { recursive: true, force: true });
  };
  try {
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
      args: [
        "--no-sandbox",
        "--disable-dev-shm-usage",
        "--no-proxy-server",
        ...args,
      ],
    });
    const context = await browser.newContext({
      ignoreHTTPSErrors: true,
      viewport: { width: 360, height: 740 },
      ...options,
    });
    context.setDefaultTimeout(10000);
    const problems = [];
    /** Every request, as `METHOD /path`. */
    const asked = [];
    const pending = new Set();
    context.on("request", (request) => {
      const { pathname } = new URL(request.url());
      asked.push(`${request.method()} ${pathname}`);
      if (pathname.startsWith("/api/")) pending.add(request);
    });
    for (const event of ["requestfinished", "requestfailed"])
      context.on(event, (request) => pending.delete(request));
    /** Until the pages have stopped asking the API. */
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
    const newPage = async () => {
      const page = await context.newPage();
      page.on("pageerror", (error) => problems.push(error.message));
      return page;
    };
    /** The API stops answering; the web's server stays. */
    const stopApi = async () => {
      await app.close();
      app = undefined;
    };

    return {
      origin,
      context,
      problems,
      asked,
      quiet,
      endSessions,
      newPage,
      stopApi,
      close,
    };
  } catch (error) {
    await close();
    throw error;
  }
}

/** What a person does and sees on the page `current` gives. */
function onPage(current, origin) {
  const heading = (name) =>
    current().getByRole("heading", { level: 1, name }).waitFor();
  const alerts = (text) =>
    current().getByRole("alert").filter({ hasText: text }).waitFor();
  const says = (text) => current().getByText(text).waitFor();
  const label = (name) => current().getByLabel(name, { exact: true });
  const button = (name) => current().getByRole("button", { name });
  const link = (name) => current().getByRole("link", { name, exact: true });
  const at = (route) => current().waitForURL(`${origin}${route}`);
  const signIn = async (who, value = PASSWORD) => {
    await label("Correo electrónico").fill(who.email ?? who);
    await label("Contraseña").fill(value);
    await label("Contraseña").press("Enter");
  };
  /** Inside that organization: its asset list, under its name. */
  const inside = async (name) => {
    await current()
      .getByRole("heading", { level: 1, name: "Activos", exact: true })
      .waitFor();
    await current().getByRole("banner").getByText(name).waitFor();
  };
  /** Nothing about these accounts is on the page. */
  const shows = async (...hidden) => {
    const text = await current().locator("body").innerText();
    for (const who of hidden)
      for (const secret of [
        who.email,
        ...who.organizations.map(({ name }) => name),
      ])
        assert.ok(!text.includes(secret), `${current().url()} shows ${secret}`);
  };
  const fits = async () =>
    assert.ok(
      await current().evaluate(
        () =>
          globalThis.document.documentElement.scrollWidth <=
          globalThis.innerWidth,
      ),
      `${current().url()} scrolls sideways`,
    );
  /** Move within the page, as a link would. */
  const visit = (route) =>
    current().evaluate((target) => {
      globalThis.history.pushState({}, "", target);
      globalThis.dispatchEvent(new globalThis.PopStateEvent("popstate"));
    }, route);
  const comeBack = () =>
    current().evaluate(() =>
      globalThis.dispatchEvent(new globalThis.Event("visibilitychange")),
    );
  /** Nothing about a session is left where a script can read it. */
  const keepsNothing = async () => {
    assert.deepEqual(
      await current().evaluate(() => [
        globalThis.localStorage.length,
        globalThis.sessionStorage.length,
        globalThis.document.cookie,
      ]),
      [0, 0, ""],
    );
  };
  return {
    heading,
    alerts,
    says,
    label,
    button,
    link,
    at,
    signIn,
    inside,
    shows,
    fits,
    visit,
    comeBack,
    keepsNothing,
  };
}

module.exports = { accounts, onPage, startWeb };
