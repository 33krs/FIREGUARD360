const assert = require("node:assert/strict");
const console = require("node:console");
const path = require("node:path");
const { mock } = require("node:test");
const { randomUUID } = require("node:crypto");
const { setTimeout: pause } = require("node:timers/promises");

const runtime = (file) => require(path.join(process.env.RUNTIME_DIR, file));
process.env.APP_PUBLIC_URL = "https://app.example.test";

const { createDatabaseClient } = runtime("common/database.js");
const { createApp } = runtime("app.js");
const { hashPassword } = runtime("modules/identidad");
const { login } = runtime("modules/identidad/aplicacion/login-service.js");
const { revokeSession } = runtime(
  "modules/identidad/aplicacion/session-service.js",
);
const { purgeAccessEvents } = runtime(
  "modules/identidad/aplicacion/access-log.js",
);
const { acceptInvitationWithPassword } = runtime(
  "modules/organizaciones/aplicacion/invitation-acceptance.js",
);
const { eraseAccount } = runtime(
  "modules/organizaciones/aplicacion/account-erasure.js",
);
const { issueInvitationToken } = runtime(
  "modules/organizaciones/dominio/invitation-token.js",
);

const PASSWORD = "a long enough password";
const WRONG = "not the password";
const DAY_MS = 24 * 60 * 60_000;

(async () => {
  const owner = createDatabaseClient(process.env.DATABASE_URL);
  const api = createDatabaseClient(process.env.APP_DATABASE_URL);
  const passwordHash = await hashPassword(PASSWORD);
  const address = (name) => `${name}-${randomUUID()}@example.test`;
  const newAccount = () =>
    owner.account.create({
      data: { emailCanonical: address("log"), passwordHash },
    });
  const of = async ({ id }) =>
    (
      await owner.accessEvent.findMany({
        where: { accountId: id },
        orderBy: { createdAt: "asc" },
      })
    ).map(({ kind }) => kind);
  const sessions = ({ id }) =>
    owner.session.count({ where: { accountId: id } });
  const together = (n, run) => Promise.all(Array.from({ length: n }, run));
  const sql = (statement) => owner.$executeRawUnsafe(statement);
  try {
    // Wrong passwords under way at once lock and log once.
    const raced = await newAccount();
    await together(12, () => login(api, raced.emailCanonical, WRONG));
    assert.deepEqual(await of(raced), ["lockout"]);

    // Leaving one session from several requests is one logout.
    const left = await newAccount();
    const token = await login(api, left.emailCanonical, PASSWORD);
    await together(8, () => revokeSession(api, token));
    assert.deepEqual(await of(left), ["login", "logout"]);

    // While a record cannot be added, nobody enters and nobody leaves.
    const stuck = await newAccount();
    const open = await login(api, stuck.emailCanonical, PASSWORD);
    await sql(
      `CREATE FUNCTION refuse_access_probe() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'refused by the probe'; END $$`,
    );
    await sql(
      `CREATE TRIGGER refuse_access_probe BEFORE INSERT ON "AccessEvent" FOR EACH ROW EXECUTE FUNCTION refuse_access_probe()`,
    );
    try {
      await assert.rejects(
        login(api, stuck.emailCanonical, PASSWORD),
        /refused by the probe/,
      );
      await assert.rejects(revokeSession(api, open), /refused by the probe/);
      assert.equal(await sessions(stuck), 1);
    } finally {
      await sql(`DROP TRIGGER refuse_access_probe ON "AccessEvent"`);
      await sql(`DROP FUNCTION refuse_access_probe()`);
    }

    // Accepting an invitation with the password is not a login.
    const invited = await newAccount();
    const organization = await owner.organization.create({
      data: { name: `access log ${randomUUID()}` },
    });
    const invitation = issueInvitationToken(new Date());
    await owner.invitation.create({
      data: {
        organizationId: organization.id,
        emailCanonical: invited.emailCanonical,
        role: "Consulta",
        tokenHash: invitation.tokenHash,
        expiresAt: invitation.expiresAt,
      },
    });
    assert.equal(
      await acceptInvitationWithPassword(api, invitation.token, PASSWORD),
      "accepted",
    );
    assert.deepEqual(await of(invited), []);

    // An erased account keeps its records, and erasing is not a logout.
    const erased = await newAccount();
    await login(api, erased.emailCanonical, PASSWORD);
    await eraseAccount(owner, erased.emailCanonical);
    assert.equal(await sessions(erased), 0);
    assert.deepEqual(await of(erased), ["login"]);

    // 12 months by the database clock, on either side of the boundary.
    const at = async (offset) => {
      const id = randomUUID();
      await sql(
        `INSERT INTO "AccessEvent" ("id", "kind", "createdAt") VALUES ('${id}', 'login', clock_timestamp() ${offset})`,
      );
      return id;
    };
    const exists = async (id) =>
      (await owner.accessEvent.findUnique({ where: { id } })) !== null;
    const past = await at("- interval '12 months' - interval '1 second'");
    const short = await at("- interval '12 months' + interval '2 minutes'");
    await purgeAccessEvents(api);
    assert.equal(await exists(past), false);
    assert.equal(await exists(short), true);

    // The server purges again a day later, and not once it is closed.
    const gone = async (id) => {
      const deadline = Date.now() + 10_000;
      while (await exists(id)) {
        assert.ok(Date.now() < deadline, "the expired record was kept");
        await pause(25);
      }
    };
    mock.timers.enable({ apis: ["setInterval"] });
    try {
      const atStart = await at("- interval '13 months'");
      const app = await createApp({ scheduledJobs: true });
      await app.init();
      await gone(atStart);
      const nextDay = await at("- interval '13 months'");
      mock.timers.tick(DAY_MS);
      await gone(nextDay);
      await app.close();
      const closed = await at("- interval '13 months'");
      mock.timers.tick(DAY_MS);
      await pause(500);
      assert.equal(await exists(closed), true);
      await purgeAccessEvents(api);
    } finally {
      mock.timers.reset();
    }
  } finally {
    await api.$disconnect();
    await owner.$disconnect();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
