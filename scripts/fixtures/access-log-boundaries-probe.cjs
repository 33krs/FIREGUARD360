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
  // What the server reports on its error output.
  let reported = "";
  const write = process.stderr.write.bind(process.stderr);
  process.stderr.write = (chunk, ...rest) => {
    reported += String(chunk);
    return write(chunk, ...rest);
  };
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

    // While a record cannot be added nobody enters, but the controls still
    // work: a session ends and wrong passwords still lock the email.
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
      await revokeSession(api, open);
      assert.equal(await sessions(stuck), 0);
      for (let i = 0; i < 5; i += 1)
        assert.equal(await login(api, stuck.emailCanonical, WRONG), null);
      assert.equal(
        await login(api, stuck.emailCanonical, PASSWORD),
        "rate_limited",
      );
    } finally {
      await sql(`DROP TRIGGER refuse_access_probe ON "AccessEvent"`);
      await sql(`DROP FUNCTION refuse_access_probe()`);
    }
    assert.deepEqual(await of(stuck), ["login"]);
    // Each lost record is reported by the database's code, not its message.
    assert.match(reported, /A logout was not recorded: [^\n]*P0001/);
    assert.match(reported, /A lockout was not recorded: [^\n]*P0001/);
    assert.doesNotMatch(reported, /refused by the probe/);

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
      // A purge that fails says why, and the next day's catches up.
      const atStart = await at("- interval '13 months'");
      const grant = "EXECUTE ON FUNCTION purge_access_events()";
      await sql(`REVOKE ${grant} FROM fireguard_app`);
      let app;
      try {
        app = await createApp({ scheduledJobs: true });
        await app.init();
        const deadline = Date.now() + 10_000;
        while (!/Old access records were kept: [^\n]*42501/.test(reported)) {
          assert.ok(Date.now() < deadline, "the failed purge said nothing");
          await pause(25);
        }
        assert.equal(await exists(atStart), true);
      } finally {
        await sql(`GRANT ${grant} TO fireguard_app`);
      }
      mock.timers.tick(DAY_MS);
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
    process.stderr.write = write;
    await api.$disconnect();
    await owner.$disconnect();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
