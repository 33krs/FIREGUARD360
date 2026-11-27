if (process.env.FIREGUARD_TEST_ISOLATED !== "1") {
  throw new Error("An explicitly isolated test database is required");
}
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const path = require("node:path");
const root = process.env.RUNTIME_DIR;
const { createApp } = require(path.join(root, "app.js"));
const { createDatabaseClient } = require(path.join(root, "database.js"));
const { authenticateSession, createSession } = require(
  path.join(root, "session-service.js"),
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

(async () => {
  const db = createDatabaseClient(process.env.DATABASE_URL);
  try {
    await checkLogout(db);
  } finally {
    await db.$disconnect();
  }
})().catch((error) => {
  require("node:console").error(error);
  process.exitCode = 1;
});
