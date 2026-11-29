if (process.env.FIREGUARD_TEST_ISOLATED !== "1") {
  throw new Error("An explicitly isolated test database is required");
}
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const path = require("node:path");
const root = process.env.RUNTIME_DIR;
const { createDatabaseClient } = require(path.join(root, "common/database.js"));
// Organization code runs as the API's database user, which row-level security
// restricts; the owner above prepares and checks.
const appDb = createDatabaseClient(process.env.APP_DATABASE_URL);
const { recordAudit } = require(
  path.join(root, "modules/auditoria/infraestructura/audit.js"),
);
const { bootstrapAdministrator } = require(
  path.join(root, "modules/organizaciones/aplicacion/bootstrap.js"),
);
const { queueInvitation } = require(
  path.join(root, "modules/organizaciones/aplicacion/invitation-outbox.js"),
);
const { acceptInvitation, acceptInvitationAsNewAccount } = require(
  path.join(root, "modules/organizaciones/aplicacion/invitation-acceptance.js"),
);

const APPEND_ONLY = /AuditEvent is append-only/;
const PASSWORD = "audit-probe-password";

/** The three operations that change an organization's data. */
async function checkOperations(db) {
  const tokens = [];
  const cipher = {
    encrypt(token) {
      tokens.push(token);
      return "encrypted";
    },
  };
  const newEmail = () => `${randomUUID()}@example.test`;
  const organization = () =>
    db.organization.create({ data: { name: "audit" } });
  const { id: organizationId } = await organization();
  const events = async () =>
    (
      await db.auditEvent.findMany({
        where: { organizationId },
        orderBy: { createdAt: "asc" },
      })
    ).map(({ id, createdAt, organizationId: owner, ...event }) => {
      assert.ok(id && createdAt && owner);
      return event;
    });
  const invitationFor = (emailCanonical) =>
    db.invitation.findFirstOrThrow({
      where: { organizationId, emailCanonical },
    });
  const membershipOf = (accountId) =>
    db.user.findUniqueOrThrow({
      where: { organizationId_accountId: { organizationId, accountId } },
    });

  const adminEmail = newEmail();
  await bootstrapAdministrator(db, {
    organizationId,
    email: adminEmail,
    password: PASSWORD,
  });
  const admin = await db.account.findUniqueOrThrow({
    where: { emailCanonical: adminEmail },
  });
  const invite = (email, role) =>
    queueInvitation(appDb, cipher, {
      organizationId,
      email,
      role,
      invitedByAccountId: admin.id,
    });

  const freshEmail = newEmail();
  await invite(freshEmail, "Operador");
  const fresh = await invitationFor(freshEmail);
  await assert.rejects(invite(freshEmail, "Operador"));
  const joined = await Promise.allSettled(
    Array.from({ length: 4 }, () =>
      acceptInvitationAsNewAccount(appDb, tokens[0], PASSWORD),
    ),
  );
  assert.equal(joined.filter((x) => x.status === "fulfilled").length, 1);
  const created = await db.account.findUniqueOrThrow({
    where: { emailCanonical: freshEmail },
  });

  const existing = await db.account.create({
    data: { emailCanonical: newEmail() },
  });
  await invite(existing.emailCanonical, "Consulta");
  const second = await invitationFor(existing.emailCanonical);
  await acceptInvitation(appDb, tokens[1], existing.id);

  const issued = (invitation) => ({
    actorAccountId: admin.id,
    action: "invitation.issued",
    entityType: "Invitation",
    entityId: invitation.id,
    before: null,
    after: {
      role: invitation.role,
      expiresAt: invitation.expiresAt.toISOString(),
    },
  });
  const accepted = async (invitation, accountId) => ({
    actorAccountId: accountId,
    action: "invitation.accepted",
    entityType: "Invitation",
    entityId: invitation.id,
    before: { consumedAt: null },
    after: {
      consumedAt: (
        await db.invitation.findUniqueOrThrow({ where: { id: invitation.id } })
      ).consumedAt.toISOString(),
      accountId,
      role: invitation.role,
    },
  });
  const recorded = await events();
  assert.deepEqual(recorded, [
    {
      actorAccountId: null,
      action: "administrator.bootstrapped",
      entityType: "User",
      entityId: (await membershipOf(admin.id)).id,
      before: null,
      after: { accountId: admin.id, role: "Administrador" },
    },
    issued(fresh),
    await accepted(fresh, created.id),
    issued(second),
    await accepted(second, existing.id),
  ]);
  const text = JSON.stringify(recorded);
  for (const secret of [
    PASSWORD,
    ...tokens,
    fresh.tokenHash,
    adminEmail,
    freshEmail,
    existing.emailCanonical,
    created.passwordHash,
  ])
    assert.equal(text.includes(secret), false);

  // If the event cannot be written, the change does not happen.
  const invited = await db.account.create({
    data: { emailCanonical: newEmail() },
  });
  await invite(invited.emailCanonical, "Consulta");
  const newcomerEmail = newEmail();
  await invite(newcomerEmail, "Consulta");
  const vacant = await organization();
  const bootstrapEmail = newEmail();
  const snapshot = async () => ({
    accounts: await db.account.count(),
    users: await db.user.count(),
    invitations: await db.invitation.findMany({ orderBy: { id: "asc" } }),
    events: await db.auditEvent.count(),
  });
  const before = await snapshot();
  await db.$executeRawUnsafe(
    `CREATE FUNCTION reject_audit_insert() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'forced audit failure'; END; $$`,
  );
  await db.$executeRawUnsafe(
    `CREATE TRIGGER reject_audit_insert BEFORE INSERT ON "AuditEvent" FOR EACH ROW EXECUTE FUNCTION reject_audit_insert()`,
  );
  try {
    for (const change of [
      () =>
        bootstrapAdministrator(db, {
          organizationId: vacant.id,
          email: bootstrapEmail,
          password: PASSWORD,
        }),
      () => invite(newEmail(), "Consulta"),
      () => acceptInvitation(appDb, tokens[2], invited.id),
      () => acceptInvitationAsNewAccount(appDb, tokens[3], PASSWORD),
    ]) {
      await assert.rejects(change(), /forced audit failure/, String(change));
      assert.deepEqual(await snapshot(), before, String(change));
    }
  } finally {
    await db.$executeRawUnsafe(
      `DROP TRIGGER reject_audit_insert ON "AuditEvent"`,
    );
    await db.$executeRawUnsafe(`DROP FUNCTION reject_audit_insert()`);
  }
}

(async () => {
  const db = createDatabaseClient(process.env.DATABASE_URL);
  try {
    const entry = {
      organizationId: randomUUID(),
      actorAccountId: randomUUID(),
      action: "invitation.accepted",
      entityId: randomUUID(),
      before: { consumedAt: null },
      after: {
        consumedAt: new Date().toISOString(),
        accountId: randomUUID(),
        role: "Operador",
      },
    };
    const started = Date.now();
    await db.$transaction((tx) => recordAudit(tx, entry));
    const mine = { where: { organizationId: entry.organizationId } };
    const [saved] = await db.auditEvent.findMany(mine);
    const { id, createdAt, ...kept } = saved;
    assert.deepEqual(kept, { ...entry, entityType: "Invitation" });
    assert.ok(id);
    // The database sets the time, with its time zone.
    assert.ok(Math.abs(createdAt.getTime() - started) < 60_000);

    // A change that rolls back leaves no record.
    await assert.rejects(
      db.$transaction(async (tx) => {
        await recordAudit(tx, entry);
        throw new Error("forced");
      }),
      /forced/,
    );

    // Records cannot be changed or removed, by any statement.
    const where = { id };
    const attempts = [
      () => db.auditEvent.update({ where, data: { action: "changed" } }),
      () => db.auditEvent.updateMany({ data: { action: "changed" } }),
      () => db.auditEvent.delete({ where }),
      () => db.auditEvent.deleteMany(),
      () => db.$executeRawUnsafe('UPDATE "AuditEvent" SET "before" = NULL'),
      () => db.$executeRawUnsafe('DELETE FROM "AuditEvent"'),
      () => db.$executeRawUnsafe('TRUNCATE "AuditEvent"'),
      () =>
        db.auditEvent.upsert({
          where,
          create: { ...entry, id, entityType: "Invitation" },
          update: { action: "changed" },
        }),
      () =>
        db.$executeRawUnsafe(
          `INSERT INTO "AuditEvent" SELECT * FROM "AuditEvent" WHERE id = '${id}' ON CONFLICT (id) DO UPDATE SET action = 'changed'`,
        ),
      () =>
        db.$executeRawUnsafe(
          `MERGE INTO "AuditEvent" t USING (SELECT '${id}'::uuid AS id) s ON t.id = s.id WHEN MATCHED THEN DELETE`,
        ),
      // Replica mode skips ordinary triggers; this one stays on.
      () =>
        db.$transaction(async (tx) => {
          await tx.$executeRawUnsafe(
            "SET LOCAL session_replication_role = replica",
          );
          await tx.$executeRawUnsafe('DELETE FROM "AuditEvent"');
        }),
    ];
    for (const attempt of attempts)
      await assert.rejects(attempt(), APPEND_ONLY, String(attempt));
    assert.deepEqual(await db.auditEvent.findMany(mine), [saved]);

    await checkOperations(db);
  } finally {
    await db.$disconnect();
    await appDb.$disconnect();
  }
})().catch((error) => {
  require("node:console").error(error);
  process.exitCode = 1;
});
