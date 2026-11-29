const assert = require("node:assert/strict");
const console = require("node:console");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const root = process.env.RUNTIME_DIR;
const { createDatabaseClient } = require(path.join(root, "common/database.js"));
// Organization code runs as the API's database user, which row-level security
// restricts; the owner above prepares and checks.
const appDb = createDatabaseClient(process.env.APP_DATABASE_URL);
const { issueInvitationToken } = require(
  path.join(root, "modules/organizaciones/dominio/invitation-token.js"),
);
const {
  acceptInvitation,
  acceptInvitationAsNewAccount,
  InvitationRejected,
  PasswordRejected,
} = require(
  path.join(root, "modules/organizaciones/aplicacion/invitation-acceptance.js"),
);
const { verifyPassword } = require(
  path.join(root, "modules/identidad/infraestructura/password.js"),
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
    const token = issueInvitationToken(new Date());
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
  await assert.rejects(acceptInvitation(appDb, first.token, other.id));
  await assert.rejects(acceptInvitation(appDb, "invalid", account.id));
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
      acceptInvitation(appDb, first.token, account.id),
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
  await assert.rejects(acceptInvitation(appDb, again.token, account.id));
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
  await assert.rejects(acceptInvitation(appDb, expired.token, other.id));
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
    await assert.rejects(acceptInvitation(appDb, rollback.token, other.id));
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

  // New accounts: password only, email taken from the invitation.
  const newEmail = () => `${randomUUID()}@example.test`;
  const accountsFor = (emailCanonical) =>
    db.account.findMany({
      where: { emailCanonical },
      include: { users: true },
    });
  const consumedAt = async ({ invitation }) =>
    (await db.invitation.findUniqueOrThrow({ where: { id: invitation.id } }))
      .consumedAt;
  const join = (invite, password = "12345678") =>
    acceptInvitationAsNewAccount(appDb, invite.token, password);

  const fresh = await makeInvite({ emailCanonical: newEmail() });
  for (const password of ["1234567", "x".repeat(129)]) {
    await assert.rejects(join(fresh, password), PasswordRejected);
  }
  await assert.rejects(
    acceptInvitationAsNewAccount(appDb, "invalid", "12345678"),
    InvitationRejected,
  );
  assert.deepEqual(await accountsFor(fresh.invitation.emailCanonical), []);
  assert.equal(await consumedAt(fresh), null);
  await join(fresh);
  const [created] = await accountsFor(fresh.invitation.emailCanonical);
  assert.equal(await verifyPassword(created.passwordHash, "12345678"), true);
  assert.deepEqual(
    created.users.map((u) => [u.organizationId, u.role]),
    [[organization.id, "Operador"]],
  );
  assert.ok(await consumedAt(fresh));
  assert.equal(await db.session.count({ where: { accountId: created.id } }), 0);
  await assert.rejects(join(fresh, "another-password"), InvitationRejected);

  const longest = await makeInvite({ emailCanonical: newEmail() });
  await join(longest, "x".repeat(128));

  const stale = await makeInvite({
    emailCanonical: newEmail(),
    expiresAt: new Date(0),
  });
  await assert.rejects(join(stale), InvitationRejected);
  assert.deepEqual(await accountsFor(stale.invitation.emailCanonical), []);

  for (const passwordHash of [null, created.passwordHash]) {
    const existing = await db.account.create({
      data: { emailCanonical: newEmail(), passwordHash },
    });
    const invite = await makeInvite({
      emailCanonical: existing.emailCanonical,
    });
    await assert.rejects(join(invite, "takeover-attempt"), InvitationRejected);
    const [unchanged] = await accountsFor(existing.emailCanonical);
    assert.equal(unchanged.passwordHash, passwordHash);
    assert.deepEqual(unchanged.users, []);
    assert.equal(await consumedAt(invite), null);
  }

  const onlyOneWins = (results) => {
    assert.equal(results.filter((x) => x.status === "fulfilled").length, 1);
    for (const result of results.filter((x) => x.status === "rejected")) {
      assert.ok(result.reason instanceof InvitationRejected, result.reason);
    }
  };
  const raced = await makeInvite({ emailCanonical: newEmail() });
  onlyOneWins(
    await Promise.allSettled(Array.from({ length: 4 }, () => join(raced))),
  );
  assert.equal((await accountsFor(raced.invitation.emailCanonical)).length, 1);

  // Two organizations inviting the same new email at once: one account, no 500.
  for (let round = 0; round < 5; round++) {
    const emailCanonical = newEmail();
    const second = await db.organization.create({ data: { name: "second" } });
    const invites = [
      await makeInvite({ emailCanonical }),
      await makeInvite({ emailCanonical, organizationId: second.id }),
    ];
    onlyOneWins(await Promise.allSettled(invites.map((i) => join(i))));
    const accounts = await accountsFor(emailCanonical);
    assert.equal(accounts.length, 1);
    assert.equal(accounts[0].users.length, 1);
    const used = await Promise.all(invites.map(consumedAt));
    assert.equal(used.filter(Boolean).length, 1);
  }

  const failing = await makeInvite({ emailCanonical: newEmail() });
  await db.$executeRawUnsafe(
    `CREATE FUNCTION reject_new_account_update() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'forced update failure'; END; $$`,
  );
  await db.$executeRawUnsafe(
    `CREATE TRIGGER reject_new_account_update BEFORE UPDATE ON "Invitation" FOR EACH ROW EXECUTE FUNCTION reject_new_account_update()`,
  );
  try {
    await assert.rejects(join(failing));
    assert.deepEqual(await accountsFor(failing.invitation.emailCanonical), []);
  } finally {
    await db.$executeRawUnsafe(
      `DROP TRIGGER reject_new_account_update ON "Invitation"`,
    );
    await db.$executeRawUnsafe(`DROP FUNCTION reject_new_account_update()`);
  }

  // Hash only for a usable invitation, and recheck it under lock afterwards.
  const argon = require("node:module").createRequire(
    path.join(root, "modules/identidad/infraestructura/password.js"),
  )("@node-rs/argon2");
  const realHash = argon.hash;
  let hashes = 0;
  let duringHash = async () => {};
  argon.hash = async (...args) => {
    hashes++;
    await duringHash();
    return realHash(...args);
  };
  try {
    const taken = await makeInvite();
    for (const token of ["invalid", stale.token, fresh.token, taken.token]) {
      await assert.rejects(
        acceptInvitationAsNewAccount(appDb, token, "12345678"),
        InvitationRejected,
      );
    }
    assert.equal(hashes, 0);
    const late = await makeInvite({ emailCanonical: newEmail() });
    duringHash = () =>
      db.invitation.update({
        where: { id: late.invitation.id },
        data: { consumedAt: new Date() },
      });
    await assert.rejects(join(late), InvitationRejected);
    assert.equal(hashes, 1);
    assert.deepEqual(await accountsFor(late.invitation.emailCanonical), []);
  } finally {
    argon.hash = realHash;
  }
})()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => Promise.all([db.$disconnect(), appDb.$disconnect()]));
