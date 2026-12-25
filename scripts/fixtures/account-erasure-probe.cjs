const assert = require("node:assert/strict");
const path = require("node:path");
const { createHash, randomUUID } = require("node:crypto");
const { spawnSync } = require("node:child_process");
const console = require("node:console");
const { setTimeout: pause } = require("node:timers/promises");

const runtime = (file) => require(`${process.env.RUNTIME_DIR}/${file}`);
const { createDatabaseClient } = runtime("common/database.js");
const { hashPassword } = runtime("modules/identidad");
const { login } = runtime("modules/identidad/aplicacion/login-service.js");
const organizations = (file) =>
  runtime(`modules/organizaciones/aplicacion/${file}.js`);
const { createOrganization } = organizations("organization-provisioning");
const { removeMember } = organizations("members");
const { acceptInvitationAsNewAccount } = organizations("invitation-acceptance");

const PASSWORD = "erase-me-password-1";
const ERASED = "Persona eliminada";
const cli = () => path.join(process.env.RUNTIME_DIR, "cli/erase-account.js");
const soon = () => new Date(Date.now() + 60 * 60_000);
const hashOf = (email) => createHash("sha256").update(email).digest("hex");

/** Run the command in a terminal, answering its two prompts. */
function erase(email, confirmation) {
  const result = spawnSync(
    "python3",
    [path.join(__dirname, "operator-cli-pty.py")],
    {
      env: {
        ...process.env,
        PROBE_CLI: cli(),
        PROBE_NODE: process.execPath,
        PROBE_STEPS: JSON.stringify([
          ["Account email: ", email],
          ...(confirmation === undefined
            ? []
            : [["Type yes to confirm: ", confirmation]]),
        ]),
      },
      encoding: "utf8",
      timeout: 30000,
    },
  );
  assert.ifError(result.error);
  return { status: result.status, output: result.stdout + result.stderr };
}

(async () => {
  const db = createDatabaseClient(process.env.DATABASE_URL);
  const run = randomUUID().slice(0, 8);
  const address = (name) => `${name}-${run}@example.com`;
  let token = 0;
  const invite = (organizationId, emailCanonical, data = {}) =>
    db.invitation.create({
      data: {
        organizationId,
        emailCanonical,
        role: "Consulta",
        tokenHash: `erasure-${run}-${(token += 1)}`,
        expiresAt: soon(),
        ...data,
      },
    });
  const newAccount = async (email) =>
    db.account.create({
      data: {
        emailCanonical: email,
        passwordHash: await hashPassword(PASSWORD),
      },
    });
  /** The tables with a row that holds the text, in any column. */
  const holding = async (text) => {
    const tables = await db.$queryRaw`
      SELECT tablename FROM pg_tables WHERE schemaname = 'public'
    `;
    const found = [];
    for (const { tablename } of tables) {
      const [{ rows }] = await db.$queryRawUnsafe(
        `SELECT count(*)::int AS rows FROM "${tablename}" t
         WHERE position($1 IN lower(t::text)) > 0`,
        text,
      );
      if (rows) found.push(tablename);
    }
    return found.sort();
  };
  /** Wait until that many statements are queued behind a lock. */
  const queued = async (count = 1) => {
    const deadline = Date.now() + 5000;
    for (;;) {
      const [{ waiting }] = await db.$queryRaw`
        SELECT count(*)::int AS waiting FROM pg_stat_activity
        WHERE wait_event_type = 'Lock'
      `;
      if (waiting >= count) return;
      assert.ok(Date.now() < deadline, "nothing waited for the lock");
      await pause(20);
    }
  };

  try {
    const a = await db.organization.create({
      data: { name: `Erase A ${run}` },
    });
    const b = await db.organization.create({
      data: { name: `Erase B ${run}` },
    });

    const email = address("erased");
    const account = await newAccount(email);
    const membership = await db.user.create({
      data: { organizationId: a.id, accountId: account.id, role: "Consulta" },
    });
    const accepted = await invite(a.id, email, { consumedAt: new Date() });
    const pending = await invite(b.id, email);
    assert.equal(typeof (await login(db, email, PASSWORD)), "string");

    const other = address("kept");
    const kept = await newAccount(other);
    const keptInvitation = await invite(a.id, other);
    assert.equal(typeof (await login(db, other, PASSWORD)), "string");

    const everything = async () =>
      JSON.stringify([
        await db.account.findMany({ orderBy: { id: "asc" } }),
        await db.session.findMany({ orderBy: { id: "asc" } }),
        await db.invitation.findMany({ orderBy: { id: "asc" } }),
        await db.loginAttempt.findMany({ orderBy: { identityHash: "asc" } }),
      ]);

    // Without a terminal there is nobody to confirm it.
    const piped = spawnSync(process.execPath, [cli()], {
      input: `${email}\nyes\n`,
      encoding: "utf8",
      timeout: 30000,
    });
    assert.equal(piped.status, 1);
    assert.match(piped.stderr, /interactive terminal/i);

    // Refused while the account belongs to an organization.
    let before = await everything();
    let outcome = erase(email, "yes");
    assert.equal(outcome.status, 1, outcome.output);
    assert.match(outcome.output, /still belongs to an organization/);
    assert.equal(await everything(), before);

    await db.user.delete({ where: { id: membership.id } });
    before = await everything();
    outcome = erase(email, "no");
    assert.equal(outcome.status, 1, outcome.output);
    assert.match(outcome.output, /Cancelled\. Nothing was written\./);
    assert.equal(await everything(), before);

    outcome = erase(`  ${email.toUpperCase()} `, "yes");
    assert.equal(outcome.status, 0, outcome.output);
    // What finds the email again in a restored backup.
    for (const id of [account.id, accepted.id, pending.id])
      assert.ok(outcome.output.includes(id), outcome.output);
    assert.equal(
      await db.account.findUnique({ where: { id: account.id } }),
      null,
    );
    assert.equal(
      await db.session.count({ where: { accountId: account.id } }),
      0,
    );
    assert.equal(
      await db.loginAttempt.count({ where: { identityHash: hashOf(email) } }),
      0,
    );
    // The invitations stay as history, without the email.
    const history = await db.invitation.findUniqueOrThrow({
      where: { id: accepted.id },
    });
    assert.deepEqual(history, { ...accepted, emailCanonical: ERASED });
    const revoked = await db.invitation.findUniqueOrThrow({
      where: { id: pending.id },
    });
    assert.equal(revoked.emailCanonical, ERASED);
    assert.ok(revoked.expiresAt <= new Date());
    const audit = await db.auditEvent.findMany({
      where: { organizationId: { in: [a.id, b.id] } },
    });
    assert.deepEqual(
      audit.map((event) => [
        event.organizationId,
        event.actorAccountId,
        event.action,
        event.entityId,
      ]),
      [[b.id, null, "invitation.revoked", pending.id]],
    );
    assert.deepEqual(await holding(email), []);
    // Nothing of anyone else changed.
    assert.deepEqual(await holding(other), ["Account", "Invitation"]);
    assert.equal(await db.session.count({ where: { accountId: kept.id } }), 1);
    assert.equal(
      await db.loginAttempt.count({ where: { identityHash: hashOf(other) } }),
      1,
    );
    assert.deepEqual(
      await db.invitation.findUniqueOrThrow({
        where: { id: keptInvitation.id },
      }),
      keptInvitation,
    );

    before = await everything();
    outcome = erase(email, "yes");
    assert.equal(outcome.status, 1, outcome.output);
    assert.match(outcome.output, /Nothing keeps that email/);
    assert.equal(await everything(), before);

    // Someone who joined through an invitation, acted and was then removed.
    const app = createDatabaseClient(process.env.APP_DATABASE_URL);
    try {
      const former = address("former");
      let link;
      const organizationId = await createOrganization(
        db,
        {
          encrypt: (value) => {
            link = value;
            return "sealed";
          },
        },
        { name: `Erase D ${run}`, email: former },
        async () => {},
      );
      await acceptInvitationAsNewAccount(app, link, PASSWORD);
      assert.equal(typeof (await login(app, former, PASSWORD)), "string");
      const founder = await newAccount(address("remover"));
      await db.user.create({
        data: { organizationId, accountId: founder.id, role: "Administrador" },
      });
      const member = await db.user.findFirstOrThrow({
        where: { organizationId, account: { emailCanonical: former } },
      });
      await removeMember(app, {
        organizationId,
        memberId: member.id,
        removedByAccountId: founder.id,
      });
      outcome = erase(former, "yes");
      assert.equal(outcome.status, 0, outcome.output);
      assert.deepEqual(await holding(former), []);
    } finally {
      await app.$disconnect();
    }

    // Leaving at the confirmation is not a yes.
    before = await everything();
    outcome = erase(other, "\u0004");
    assert.equal(outcome.status, 1, outcome.output);
    assert.equal(await everything(), before);

    // Someone invited who never accepted has no account, only the email.
    const invited = address("invited");
    const unanswered = await invite(a.id, invited);
    outcome = erase(invited, "yes");
    assert.equal(outcome.status, 0, outcome.output);
    assert.match(outcome.output, /No account used that email/);
    assert.ok(outcome.output.includes(unanswered.id), outcome.output);
    assert.equal(
      (await db.invitation.findUniqueOrThrow({ where: { id: unanswered.id } }))
        .emailCanonical,
      ERASED,
    );
    assert.deepEqual(await holding(invited), []);

    // An email that only has failed logins against it.
    const stranger = address("stranger");
    assert.equal(await login(db, stranger, PASSWORD), null);
    outcome = erase(stranger, "yes");
    assert.equal(outcome.status, 0, outcome.output);
    assert.equal(
      await db.loginAttempt.count({
        where: { identityHash: hashOf(stranger) },
      }),
      0,
    );

    const { eraseAccount, AccountStillBelongs } = runtime(
      "modules/organizaciones/aplicacion/account-erasure.js",
    );

    // An invitation being accepted: the erasure waits and then refuses.
    const joining = address("joining");
    const joiner = await newAccount(joining);
    const offer = await invite(a.id, joining);
    let erasing;
    await db.$transaction(
      async (tx) => {
        await tx.$queryRaw`
          SELECT id FROM "Invitation" WHERE id = ${offer.id}::uuid FOR UPDATE
        `;
        erasing = assert.rejects(
          eraseAccount(db, joining),
          AccountStillBelongs,
        );
        await queued();
        await tx.user.create({
          data: {
            organizationId: a.id,
            accountId: joiner.id,
            role: "Consulta",
          },
        });
      },
      { timeout: 15000 },
    );
    await erasing;
    assert.deepEqual(await holding(joining), ["Account", "Invitation"]);

    // A login under way: the erasure waits and then takes its session too.
    const entering = address("entering");
    const visitor = await newAccount(entering);
    await db.$transaction(
      async (tx) => {
        await tx.loginAttempt.create({
          data: { identityHash: hashOf(entering) },
        });
        await tx.$queryRaw`
          SELECT id FROM "Account" WHERE id = ${visitor.id}::uuid FOR UPDATE
        `;
        erasing = eraseAccount(db, entering);
        await queued();
        await tx.session.create({
          data: { accountId: visitor.id, tokenHash: `entering-${run}` },
        });
      },
      { timeout: 15000 },
    );
    assert.deepEqual(await erasing, {
      accountId: visitor.id,
      invitationIds: [],
    });
    assert.deepEqual(await holding(entering), []);
    assert.equal(
      await db.session.count({ where: { accountId: visitor.id } }),
      0,
    );

    // A login queued behind another one while the erasure waits: it must answer
    // wrong credentials, not fail.
    const returning = address("returning");
    await newAccount(returning);
    assert.equal(await login(db, returning, "not-the-password"), null);
    let second;
    await db.$transaction(
      async (tx) => {
        await tx.$queryRaw`
          SELECT 1 FROM "LoginAttempt"
          WHERE "identityHash" = ${hashOf(returning)} FOR UPDATE
        `;
        erasing = eraseAccount(db, returning);
        await queued();
        second = login(db, returning, PASSWORD);
        second.catch(() => {});
        await queued(2);
      },
      { timeout: 15000 },
    );
    await erasing;
    assert.equal(await second, null);

    // The administrator bootstrap meanwhile: no deadlock for either.
    const { bootstrapAdministrator } = runtime(
      "modules/organizaciones/aplicacion/bootstrap.js",
    );
    const founder = address("founder");
    await newAccount(founder);
    const c = await db.organization.create({
      data: { name: `Erase C ${run}` },
    });
    await invite(c.id, founder, { role: "Administrador" });
    let booting;
    await db.$transaction(
      async (tx) => {
        await tx.$executeRawUnsafe('LOCK TABLE "AuditEvent" IN EXCLUSIVE MODE');
        erasing = eraseAccount(db, founder);
        await queued();
        booting = bootstrapAdministrator(db, {
          organizationId: c.id,
          email: founder,
          password: PASSWORD,
        });
        booting.catch(() => {});
        await queued(2);
      },
      { timeout: 15000 },
    );
    await erasing;
    await booting;
  } finally {
    await db.$disconnect();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
