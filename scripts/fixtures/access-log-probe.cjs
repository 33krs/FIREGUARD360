const assert = require("node:assert/strict");
const console = require("node:console");
const { fetch } = globalThis;
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const { setTimeout: pause } = require("node:timers/promises");

const runtime = (file) => require(path.join(process.env.RUNTIME_DIR, file));
const ORIGIN = "https://app.example.test";
process.env.APP_PUBLIC_URL = ORIGIN;

const { createDatabaseClient } = runtime("common/database.js");
const { createApp } = runtime("app.js");
const { hashPassword, checkPassword } = runtime("modules/identidad");

const PASSWORD = "a long enough password";
const MONTH = 30 * 24 * 60 * 60_000;

(async () => {
  const owner = createDatabaseClient(process.env.DATABASE_URL);
  const api = createDatabaseClient(process.env.APP_DATABASE_URL);
  const run = randomUUID().slice(0, 8);
  const newAccount = async (name) =>
    owner.account.create({
      data: {
        emailCanonical: `${name}-${run}@example.test`,
        passwordHash: await hashPassword(PASSWORD),
      },
    });
  let app;
  try {
    const visitor = await newAccount("visitor");
    const locked = await newAccount("locked");
    // Only what this probe causes: the table is shared with the other probes.
    const [{ since }] =
      await owner.$queryRaw`SELECT clock_timestamp() AS since`;
    const logged = async () =>
      (
        await owner.accessEvent.findMany({
          where: { createdAt: { gte: since } },
          orderBy: { createdAt: "asc" },
        })
      ).map(({ kind, accountId }) => [kind, accountId]);

    // Past the 12 months and short of them, left before the server starts.
    const expired = await owner.accessEvent.create({
      data: { kind: "login", createdAt: new Date(Date.now() - 13 * MONTH) },
    });
    const recent = await owner.accessEvent.create({
      data: { kind: "login", createdAt: new Date(Date.now() - 11 * MONTH) },
    });

    app = await createApp({ scheduledJobs: true });
    await app.listen(0, "127.0.0.1");
    const url = await app.getUrl();
    const post = (route, headers, body) =>
      fetch(`${url}/api/v1/${route}`, {
        method: "POST",
        headers: { origin: ORIGIN, ...headers },
        body,
      });
    const login = (email, password) =>
      post(
        "login",
        { "content-type": "application/json" },
        JSON.stringify({ email, password }),
      );

    // The server deletes what is past its time on its own.
    const deadline = Date.now() + 10_000;
    while (await owner.accessEvent.findUnique({ where: { id: expired.id } })) {
      assert.ok(Date.now() < deadline, "the expired record was kept");
      await pause(50);
    }
    assert.ok(await owner.accessEvent.findUnique({ where: { id: recent.id } }));

    // A wrong password on its own is not logged.
    let response = await login(visitor.emailCanonical, "not the password");
    assert.equal(response.status, 401);
    assert.deepEqual(await logged(), []);

    response = await login(visitor.emailCanonical, PASSWORD);
    assert.equal(response.status, 200);
    const cookie = response.headers.get("set-cookie").split(";")[0];
    assert.deepEqual(await logged(), [["login", visitor.id]]);

    response = await post("logout", { cookie });
    assert.equal(response.status, 200);
    // The session is gone, so leaving again is refused and not logged.
    assert.equal((await post("logout", { cookie })).status, 403);
    assert.deepEqual(await logged(), [
      ["login", visitor.id],
      ["logout", visitor.id],
    ]);

    // Five failures in a row lock the email once, however long it is tried.
    const attempts = async (email, times) => {
      const answers = [];
      for (let i = 0; i < times; i += 1)
        answers.push((await login(email, "not the password")).status);
      return answers;
    };
    await attempts(locked.emailCanonical, 5);
    assert.equal((await login(locked.emailCanonical, PASSWORD)).status, 429);
    assert.deepEqual((await logged()).slice(2), [["lockout", locked.id]]);

    // Accepting an invitation proves the password without entering.
    const member = await newAccount("member");
    assert.equal(
      await checkPassword(api, member.emailCanonical, PASSWORD),
      member.id,
    );
    assert.equal((await logged()).length, 3);
    // It locks an email all the same; one with no account names nobody.
    const unknown = `unknown-${run}@example.test`;
    for (let i = 0; i < 6; i += 1)
      await checkPassword(api, unknown, "not the password");
    assert.deepEqual((await logged()).slice(3), [["lockout", null]]);

    // The API only adds records: it cannot read, change or remove them, nor
    // date one so that it outlives its 12 months.
    for (const statement of [
      'SELECT count(*) FROM "AccessEvent"',
      'UPDATE "AccessEvent" SET "kind" = \'logout\'',
      'DELETE FROM "AccessEvent"',
      'INSERT INTO "AccessEvent" ("id", "kind", "createdAt") VALUES (gen_random_uuid(), \'login\', \'2099-01-01\')',
    ])
      await assert.rejects(
        api.$queryRawUnsafe(statement),
        /permission denied/,
        statement,
      );
    assert.equal((await logged()).length, 4);
  } finally {
    await app?.close();
    await api.$disconnect();
    await owner.$disconnect();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
