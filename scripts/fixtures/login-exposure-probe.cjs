if (process.env.FIREGUARD_TEST_ISOLATED !== "1") {
  throw new Error("An explicitly isolated test database is required");
}
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const path = require("node:path");
const root = process.env.RUNTIME_DIR;
const { createApp } = require(path.join(root, "app.js"));
const { createDatabaseClient } = require(path.join(root, "common/database.js"));
const { hashPassword } = require(
  path.join(root, "modules/identidad/infraestructura/password.js"),
);
const { authenticateSession, createSession } = require(
  path.join(root, "modules/identidad/aplicacion/session-service.js"),
);

const ORIGIN = "https://app.example.test";

/** Run against the real application, started with the given environment. */
async function withApp(env, use) {
  Object.assign(process.env, { APP_PUBLIC_URL: `${ORIGIN}/` }, env);
  const app = await createApp();
  await app.listen(0, "127.0.0.1");
  try {
    await use(`http://127.0.0.1:${app.getHttpServer().address().port}/api/v1`);
  } finally {
    await app.close();
    for (const name of Object.keys(env)) delete process.env[name];
  }
}

const newAccount = (db, data) =>
  db.account.create({
    data: { emailCanonical: `${randomUUID()}@example.test`, ...data },
  });

async function checkLogout(db) {
  const account = await newAccount(db);
  const token = await createSession(db, account.id);
  const other = await createSession(db, account.id);
  const sessions = () => db.session.count({ where: { accountId: account.id } });
  await withApp({}, async (api) => {
    const logout = (headers) =>
      globalThis.fetch(`${api}/logout`, { method: "POST", headers });
    const cookie = `session=${token}`;
    for (const headers of [
      { origin: ORIGIN },
      { cookie },
      { cookie, origin: "https://evil.example" },
      { cookie: `${cookie}; session=${other}`, origin: ORIGIN },
      { cookie: "session=unknown", origin: ORIGIN },
    ]) {
      const rejected = await logout(headers);
      assert.equal(rejected.status, 403, JSON.stringify(headers.origin));
      assert.equal(rejected.headers.get("set-cookie"), null);
      assert.equal(await sessions(), 2);
    }

    const done = await logout({ cookie, origin: ORIGIN });
    assert.equal(done.status, 200);
    assert.deepEqual(await done.json(), { authenticated: false });
    const cleared = done.headers.get("set-cookie");
    for (const attribute of [
      /^session=;/,
      /Path=\//,
      /Expires=Thu, 01 Jan 1970/,
      /HttpOnly/,
      /Secure/,
      /SameSite=Lax/,
    ])
      assert.match(cleared, attribute);
    // Only this session ends, and its token cannot be used again.
    assert.equal(await sessions(), 1);
    assert.equal(await authenticateSession(db, token), null);
    assert.equal(await authenticateSession(db, other), account.id);
    assert.equal((await logout({ cookie, origin: ORIGIN })).status, 403);
  });
}

/** The public login, its limit per client address and the proxies it believes. */
async function checkLogin(db) {
  const password = "exposure-probe-password";
  const account = await newAccount(db, {
    passwordHash: await hashPassword(password),
  });
  const credentials = { email: account.emailCanonical, password };
  const post = (api, headers = {}, body = {}) =>
    globalThis.fetch(`${api}/login`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: ORIGIN,
        ...headers,
      },
      body: JSON.stringify(body),
    });
  // An empty body reaches the handler (400) and counts against the limit.
  const statuses = async (api, count, forwarded) => {
    const result = [];
    for (let i = 0; i < count; i++) {
      const headers = { "x-forwarded-for": forwarded(i) };
      result.push((await post(api, headers)).status);
    }
    return result;
  };
  const tenThenLimited = [...Array(10).fill(400), 429];
  const forged = (i) => `203.0.113.${i}`;

  // No proxy is trusted: a header cannot choose the client address.
  await withApp({}, async (api) => {
    const signedIn = await post(api, {}, credentials);
    assert.equal(signedIn.status, 200);
    const cookie = signedIn.headers.get("set-cookie").split(";")[0];
    const signedOut = await globalThis.fetch(`${api}/logout`, {
      method: "POST",
      headers: { cookie, origin: ORIGIN },
    });
    assert.equal(signedOut.status, 200);
    assert.deepEqual(await statuses(api, 9, forged), Array(9).fill(400));
    // The eleventh request is refused even with the right password.
    const limited = await post(
      api,
      { "x-forwarded-for": "203.0.113.99" },
      credentials,
    );
    assert.equal(limited.status, 429);
    assert.equal(limited.headers.get("set-cookie"), null);
    assert.equal((await globalThis.fetch(`${api}/salud`)).status, 200);
  });
  assert.equal(await db.session.count({ where: { accountId: account.id } }), 0);

  // A listed proxy: the address it appends identifies the client, and what the
  // client wrote before it is ignored.
  await withApp({ TRUSTED_PROXIES: "127.0.0.1" }, async (api) => {
    const through = (address) => (i) => `198.51.100.${i}, ${address}`;
    assert.deepEqual(
      await statuses(api, 11, through("203.0.113.1")),
      tenThenLimited,
    );
    assert.deepEqual(await statuses(api, 1, through("203.0.113.2")), [400]);
  });

  // A list without the connecting address changes nothing.
  await withApp({ TRUSTED_PROXIES: "192.0.2.0/24" }, async (api) => {
    assert.deepEqual(await statuses(api, 11, forged), tenThenLimited);
  });
}

(async () => {
  const db = createDatabaseClient(process.env.DATABASE_URL);
  try {
    await checkLogout(db);
    await checkLogin(db);
  } finally {
    await db.$disconnect();
  }
})().catch((error) => {
  require("node:console").error(error);
  process.exitCode = 1;
});
