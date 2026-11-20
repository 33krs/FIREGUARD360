const assert = require("node:assert/strict");
const console = require("node:console");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const root = process.env.RUNTIME_DIR;
const { createDatabaseClient } = require(path.join(root, "database.js"));
const { issueInvitationToken } = require(
  path.join(root, "invitation-token.js"),
);
const { acceptInvitation } = require(
  path.join(root, "invitation-acceptance.js"),
);
const db = createDatabaseClient(process.env.DATABASE_URL);
(async () => {
  const organization = await db.organization.create({
    data: { name: "acceptance test" },
  });
  const email = `${randomUUID()}@example.test`;
  const account = await db.account.create({ data: { emailCanonical: email } });
  const other = await db.account.create({
    data: { emailCanonical: `${randomUUID()}@example.test` },
  });
  const makeInvite = async (overrides = {}) => {
    const token = issueInvitationToken();
    const invitation = await db.invitation.create({
      data: {
        organizationId: organization.id,
        emailCanonical: email,
        role: "Operador",
        tokenHash: token.tokenHash,
        expiresAt: token.expiresAt,
        ...overrides,
      },
    });
    return { token: token.token, invitation };
  };
  const first = await makeInvite();
  await assert.rejects(acceptInvitation(db, first.token, other.id));
  await assert.rejects(acceptInvitation(db, "invalid", account.id));
  assert.equal(
    (
      await db.invitation.findUniqueOrThrow({
        where: { id: first.invitation.id },
      })
    ).consumedAt,
    null,
  );
  assert.equal(await db.user.count({ where: { accountId: account.id } }), 0);
  const outcomes = await Promise.allSettled(
    Array.from({ length: 8 }, () =>
      acceptInvitation(db, first.token, account.id),
    ),
  );
  assert.equal(outcomes.filter((x) => x.status === "fulfilled").length, 1);
  const membership = await db.user.findUniqueOrThrow({
    where: {
      organizationId_accountId: {
        organizationId: organization.id,
        accountId: account.id,
      },
    },
  });
  assert.equal(membership.role, "Operador");
  assert.ok(
    (
      await db.invitation.findUniqueOrThrow({
        where: { id: first.invitation.id },
      })
    ).consumedAt,
  );
  const again = await makeInvite({ role: "Administrador" });
  await assert.rejects(acceptInvitation(db, again.token, account.id));
  assert.equal(
    (
      await db.invitation.findUniqueOrThrow({
        where: { id: again.invitation.id },
      })
    ).consumedAt,
    null,
  );
  assert.equal(
    (await db.user.findUniqueOrThrow({ where: { id: membership.id } })).role,
    "Operador",
  );
  const expired = await makeInvite({
    expiresAt: new Date(0),
    emailCanonical: other.emailCanonical,
  });
  await assert.rejects(acceptInvitation(db, expired.token, other.id));
  assert.equal(
    (
      await db.invitation.findUniqueOrThrow({
        where: { id: expired.invitation.id },
      })
    ).consumedAt,
    null,
  );
  assert.equal(await db.user.count({ where: { accountId: other.id } }), 0);
  const rollback = await makeInvite({ emailCanonical: other.emailCanonical });
  await db.$executeRawUnsafe(
    `CREATE FUNCTION reject_acceptance_update() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'forced update failure'; END; $$`,
  );
  await db.$executeRawUnsafe(
    `CREATE TRIGGER reject_acceptance_update BEFORE UPDATE ON "Invitation" FOR EACH ROW EXECUTE FUNCTION reject_acceptance_update()`,
  );
  try {
    await assert.rejects(acceptInvitation(db, rollback.token, other.id));
    assert.equal(await db.user.count({ where: { accountId: other.id } }), 0);
    assert.equal(
      (
        await db.invitation.findUniqueOrThrow({
          where: { id: rollback.invitation.id },
        })
      ).consumedAt,
      null,
    );
  } finally {
    await db.$executeRawUnsafe(
      `DROP TRIGGER reject_acceptance_update ON "Invitation"`,
    );
    await db.$executeRawUnsafe(`DROP FUNCTION reject_acceptance_update()`);
  }
})()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => db.$disconnect());
