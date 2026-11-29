if (process.env.FIREGUARD_TEST_ISOLATED !== "1") {
  throw new Error("An explicitly isolated test database is required");
}
// Fail unless the last line is reached: an event loop that empties early would
// otherwise exit as a success.
process.exitCode = 1;
const console = require("node:console");
const assert = require("node:assert/strict");
const { randomBytes, randomUUID } = require("node:crypto");
const http = require("node:http");
const https = require("node:https");
const path = require("node:path");
const { setTimeout: delay } = require("node:timers/promises");
const { chromium } = require("playwright");
const root = process.env.RUNTIME_DIR;
const { createApp } = require(path.join(root, "app.js"));
const { createDatabaseClient } = require(path.join(root, "common/database.js"));
// Organization code runs as the API's database user, which row-level security
// restricts; the owner above prepares and checks.
const appDb = createDatabaseClient(process.env.APP_DATABASE_URL);
const { createOutboxCipher } = require(
  path.join(
    root,
    "modules/organizaciones/infraestructura/outbox-encryption.js",
  ),
);
const { queueInvitation } = require(
  path.join(root, "modules/organizaciones/aplicacion/invitation-outbox.js"),
);
const { createSession } = require(
  path.join(root, "modules/identidad/aplicacion/session-service.js"),
);
const { readMail, startSmtpServer } = require("./smtp-test-server.cjs");

const KEY = randomBytes(32).toString("base64");
const SMTP_PASSWORD = "browser-probe-password";
const PASSWORD = "contraseña segura";
// The application is published under a path, as behind a shared proxy.
const PREFIX = "/app";

const newEmail = () => `${randomUUID()}@example.test`;

/** HTTPS in front of the application, removing the path prefix. */
async function startFront(credentials) {
  const front = { seen: [] };
  front.server = https.createServer(credentials, (request, response) => {
    front.seen.push(`${request.url} ${JSON.stringify(request.headers)}`);
    if (!request.url.startsWith(`${PREFIX}/`)) {
      response.statusCode = 404;
      return response.end();
    }
    const upstream = http.request(
      {
        host: "127.0.0.1",
        port: front.appPort,
        path: request.url.slice(PREFIX.length),
        method: request.method,
        headers: request.headers,
      },
      (answer) => {
        response.writeHead(answer.statusCode, answer.headers);
        answer.pipe(response);
      },
    );
    upstream.on("error", () => {
      response.statusCode = 502;
      response.end();
    });
    request.pipe(upstream);
  });
  await new Promise((resolve) => front.server.listen(0, "127.0.0.1", resolve));
  front.origin = `https://127.0.0.1:${front.server.address().port}`;
  return front;
}

(async () => {
  const smtp = await startSmtpServer(SMTP_PASSWORD);
  const front = await startFront(smtp.credentials);
  const publicUrl = `${front.origin}${PREFIX}/`;
  Object.assign(process.env, {
    APP_PUBLIC_URL: publicUrl,
    TRUSTED_PROXIES: "127.0.0.1",
    INVITATION_OUTBOX_ENCRYPTION_KEY: KEY,
    SMTP_HOST: "127.0.0.1",
    SMTP_PORT: String(smtp.port),
    SMTP_SECURE: "true",
    SMTP_USER: "mailer",
    SMTP_PASSWORD,
    SMTP_FROM: "no-reply@example.test",
  });
  const db = createDatabaseClient(process.env.DATABASE_URL);
  let app;
  let browser;
  try {
    // Earlier probes leave queued rows encrypted with their own keys.
    await db.invitationOutbox.deleteMany({});
    const admin = await db.account.create({
      data: { emailCanonical: newEmail() },
    });
    const organization = async (name) => {
      const { id } = await db.organization.create({ data: { name } });
      await db.user.create({
        data: {
          organizationId: id,
          accountId: admin.id,
          role: "Administrador",
        },
      });
      return id;
    };
    const first = await organization("page-first");
    const second = await organization("page-second");
    const email = newEmail();
    const other = newEmail();
    for (const [organizationId, to] of [
      [first, email],
      [second, email],
      [first, other],
    ]) {
      await queueInvitation(appDb, createOutboxCipher(KEY), {
        organizationId,
        email: to,
        role: "Consulta",
        invitedByAccountId: admin.id,
      });
    }

    app = await createApp();
    await app.listen(0, "127.0.0.1");
    front.appPort = app.getHttpServer().address().port;

    // The links exactly as they arrive by email.
    const end = Date.now() + 15000;
    while (smtp.state.mails.length < 3) {
      assert.ok(Date.now() < end, "timed out waiting for the mails");
      await delay(50);
    }
    const link = (to, name) => {
      const mail = smtp.state.mails
        .filter((received) => received.to.includes(to))
        .map((received) => readMail(received.raw))
        .find(({ text }) => text.includes(name));
      return mail.text.match(/https:\S+/)[0];
    };
    const links = {
      create: link(email, "page-first"),
      existing: link(email, "page-second"),
      other: link(other, "page-first"),
    };
    const tokens = Object.values(links).map((value) => value.split("=")[1]);
    assert.ok(links.create.startsWith(`${publicUrl}invitacion#token=`));

    browser = await chromium.launch({
      args: ["--no-sandbox", "--disable-dev-shm-usage", "--no-proxy-server"],
    });
    const context = await browser.newContext({ ignoreHTTPSErrors: true });
    context.setDefaultTimeout(10000);
    const problems = [];
    const open = async (address) => {
      const page = await context.newPage();
      page.on("pageerror", (error) => problems.push(error.message));
      page.on("console", (entry) => {
        if (/Content Security Policy|Refused to/i.test(entry.text()))
          problems.push(entry.text());
      });
      await page.goto(address);
      return page;
    };
    const says = (page, pattern) =>
      page.locator("[role=status]", { hasText: pattern }).waitFor();
    const password = (page) => page.getByLabel("Contraseña", { exact: true });
    const repeat = (page) => page.getByLabel("Repetir contraseña");
    const mailbox = (page) => page.getByLabel(/^Correo/);
    const submit = (page) =>
      page.getByRole("button", { name: "Aceptar invitación" }).click();
    const create = async (page, value = PASSWORD, again = value) => {
      await password(page).fill(value);
      await repeat(page).fill(again);
      await submit(page);
    };
    const useAccount = async (page, value) => {
      await page.getByRole("radio", { name: "Ya tengo cuenta" }).check();
      await password(page).fill(value);
      await submit(page);
    };
    const memberships = (address) =>
      db.user.count({ where: { account: { emailCanonical: address } } });
    const sessions = () =>
      db.session.count({
        where: { account: { emailCanonical: { in: [email, other] } } },
      });
    const calls = (route) =>
      front.seen.filter((line) => line.startsWith(`${PREFIX}/api/v1/${route} `))
        .length;

    // A first-time person creates the account from the link.
    let page = await open(links.create);
    await password(page).waitFor();
    assert.equal(page.url(), `${publicUrl}invitacion`);
    assert.equal(await mailbox(page).count(), 0);
    await create(page, "corta");
    await says(page, /de 8 a 128 caracteres/);
    await create(page, PASSWORD, `${PASSWORD} distinta`);
    await says(page, /no coinciden/);
    assert.equal(calls("invitations/accept-new"), 0);
    await create(page);
    await says(page, /quedó aceptada/);
    assert.equal(await password(page).isVisible(), false);
    assert.equal(await memberships(email), 1);
    assert.equal(await sessions(), 0);

    // The same link in the same tab again: used, and the page says what to try.
    await page.goto(links.create);
    await password(page).waitFor();
    assert.equal(page.url(), `${publicUrl}invitacion`);
    await create(page);
    await says(page, /No se pudo aceptar.*«Ya tengo cuenta»/s);
    assert.equal(await memberships(email), 1);

    // A link without a token offers no form.
    page = await open(`${publicUrl}invitacion`);
    await says(page, /enlace no es válido/);
    assert.equal(await password(page).isVisible(), false);

    // Someone with an account accepts with its password. No session is created,
    // and one already open in this browser stays as it was.
    await context.addCookies([
      {
        name: "session",
        value: await createSession(db, admin.id),
        url: front.origin,
      },
    ]);
    const cookies = await context.cookies();
    const ACCEPT = "invitations/accept-existing";
    page = await open(links.existing);
    await page.getByRole("radio", { name: "Ya tengo cuenta" }).check();
    assert.equal(await repeat(page).isVisible(), false);
    assert.equal(await mailbox(page).count(), 0);
    await page.getByText(/del correo al que llegó la invitación/).waitFor();
    await submit(page);
    await says(page, /Escriba su contraseña/);
    assert.equal(calls(ACCEPT), 0);
    await useAccount(page, "no es esta");
    await says(page, /contraseña no es correcta.*«Crear mi cuenta»/s);
    await useAccount(page, PASSWORD);
    await says(page, /quedó aceptada/);
    assert.equal(await memberships(email), 2);
    assert.equal(await sessions(), 0);
    assert.deepEqual(await context.cookies(), cookies);
    assert.equal(await db.session.count({ where: { accountId: admin.id } }), 1);

    // Without an account for the invited email, no password works.
    page = await open(links.other);
    await useAccount(page, PASSWORD);
    await says(page, /contraseña no es correcta/);
    assert.equal(await memberships(other), 0);

    // One request at a time.
    page = await open(links.other);
    let release;
    const held = new Promise((resolve) => (release = resolve));
    await page.route(`**/api/v1/${ACCEPT}`, async (route) => {
      await held;
      await route.continue();
    });
    await useAccount(page, PASSWORD);
    await says(page, /Enviando/);
    assert.equal(await page.getByRole("button").isDisabled(), true);
    release();
    await says(page, /contraseña no es correcta/);

    // Passwords are counted in code points, as the server does.
    for (const value of ["\u{1F525}".repeat(7), "a".repeat(129)]) {
      page = await open(links.other);
      await create(page, value);
      await says(page, /de 8 a 128 caracteres/);
    }

    // Too many attempts and an unusable link are explained.
    for (const [status, message] of [
      [429, /Demasiados intentos/],
      [400, /usted ya sea miembro/],
    ]) {
      page = await open(links.other);
      await page.route(`**/api/v1/${ACCEPT}`, (route) =>
        route.fulfill({ status }),
      );
      await useAccount(page, PASSWORD);
      await says(page, message);
    }

    // Failures that are not about the invitation.
    page = await open(links.other);
    await page.route("**/api/v1/**", (route) => route.abort());
    await create(page);
    await says(page, /No se pudo conectar/);
    await page.unroute("**/api/v1/**");
    await page.route("**/api/v1/**", (route) => route.fulfill({ status: 500 }));
    await create(page);
    await says(page, /Ocurrió un error/);
    await page.unroute("**/api/v1/**");
    for (let request = 0; request < 5; request++) {
      await globalThis.fetch(
        `http://127.0.0.1:${front.appPort}/api/v1/invitations/accept-new`,
        { method: "POST" },
      );
    }
    await create(page);
    await says(page, /Demasiados intentos/);
    assert.equal(await memberships(other), 0);

    assert.deepEqual(problems, []);
    // The page never logs in or out.
    assert.equal(calls("login"), 0);
    assert.equal(calls("logout"), 0);
    // No request carried a token in its address or headers.
    for (const token of tokens) {
      assert.ok(!front.seen.some((line) => line.includes(token)));
    }
    console.log(
      "PASS both ways of accepting from the emailed link in Chromium",
    );
    process.exitCode = 0;
  } finally {
    await browser?.close();
    await app?.close();
    front.server.closeAllConnections();
    front.server.close();
    smtp.server.close();
    await db.$disconnect();
    await appDb.$disconnect();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
