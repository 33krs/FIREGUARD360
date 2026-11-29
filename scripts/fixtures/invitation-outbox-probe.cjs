const console = require("node:console");
const assert = require("node:assert/strict");
const { randomBytes, randomUUID, createHash } = require("node:crypto");
const path = require("node:path");
const root = process.env.RUNTIME_DIR;
const { createDatabaseClient } = require(path.join(root, "common/database.js"));
// Organization code runs as the API's database user, which row-level security
// restricts; the owner above prepares and checks.
const appDb = createDatabaseClient(process.env.APP_DATABASE_URL);
const { queueInvitation } = require(
  path.join(root, "modules/organizaciones/aplicacion/invitation-outbox.js"),
);
const { createOutboxCipher } = require(
  path.join(
    root,
    "modules/organizaciones/infraestructura/outbox-encryption.js",
  ),
);
const { digestInvitationToken } = require(
  path.join(root, "modules/organizaciones/dominio/invitation-token.js"),
);
const db = createDatabaseClient(process.env.DATABASE_URL);
const cipher = createOutboxCipher(randomBytes(32).toString("base64"));
const state = async () =>
  createHash("sha256")
    .update(
      JSON.stringify(
        await db.$queryRawUnsafe(
          `SELECT json_build_object('organizations',(SELECT json_agg(x ORDER BY id) FROM "Organization" x),'invitations',(SELECT json_agg(x ORDER BY id) FROM "Invitation" x),'outbox',(SELECT json_agg(x ORDER BY "invitationId") FROM "InvitationOutbox" x)) AS state`,
        ),
      ),
    )
    .digest("hex");
(async () => {
  const org = await db.organization.create({ data: { name: "outbox test" } });
  const org2 = await db.organization.create({ data: { name: "outbox other" } });
  const input = {
    organizationId: org.id,
    email: " Concurrent+Alias@EXAMPLE.TEST ",
    role: "Consulta",
    invitedByAccountId: undefined,
  };
  const inviter = await db.account.create({
    data: { emailCanonical: `${randomUUID()}@example.test` },
  });
  for (const { id } of [org, org2])
    await db.user.create({
      data: {
        organizationId: id,
        accountId: inviter.id,
        role: "Administrador",
      },
    });
  input.invitedByAccountId = inviter.id;
  const attempts = await Promise.allSettled(
    Array.from({ length: 12 }, (_, i) =>
      queueInvitation(appDb, cipher, {
        ...input,
        email: i % 2 ? input.email : "concurrent+alias@example.test",
      }),
    ),
  );
  assert.equal(attempts.filter((x) => x.status === "fulfilled").length, 1);
  const invitation = await db.invitation.findFirstOrThrow({
    where: { organizationId: org.id },
  });
  const outbox = await db.invitationOutbox.findUniqueOrThrow({
    where: { invitationId: invitation.id },
  });
  const token = cipher.decrypt(outbox.encryptedToken, invitation.id);
  assert.equal(digestInvitationToken(token), invitation.tokenHash);
  assert.equal(outbox.encryptedToken.includes(token), false);
  assert.equal(outbox.attempts, 0);
  assert.equal(outbox.sentAt, null);
  assert.ok(invitation.expiresAt.getTime() - Date.now() > 86400000 - 15000);
  assert.ok(invitation.expiresAt.getTime() - Date.now() <= 86400000);
  let before = await state();
  await assert.rejects(queueInvitation(appDb, cipher, input));
  assert.equal(await state(), before);
  await assert.rejects(
    queueInvitation(
      appDb,
      {
        encrypt() {
          throw Error("forced cipher failure");
        },
      },
      { ...input, email: "cipher-failure@example.test" },
    ),
  );
  assert.equal(await state(), before);
  await db.$executeRawUnsafe(
    `CREATE FUNCTION reject_outbox() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'forced outbox failure'; END; $$`,
  );
  await db.$executeRawUnsafe(
    `CREATE TRIGGER reject_outbox BEFORE INSERT ON "InvitationOutbox" FOR EACH ROW EXECUTE FUNCTION reject_outbox()`,
  );
  try {
    await assert.rejects(
      queueInvitation(appDb, cipher, {
        ...input,
        email: "rollback@example.test",
      }),
    );
    assert.equal(await state(), before);
  } finally {
    await db.$executeRawUnsafe(
      `DROP TRIGGER reject_outbox ON "InvitationOutbox"`,
    );
    await db.$executeRawUnsafe(`DROP FUNCTION reject_outbox()`);
  }
  await queueInvitation(appDb, cipher, { ...input, organizationId: org2.id });
  await db.invitation.update({
    where: { id: invitation.id },
    data: { expiresAt: new Date(Date.now() - 1000) },
  });
  await queueInvitation(appDb, cipher, input);
  const active = await db.invitation.findFirstOrThrow({
    where: { organizationId: org.id, expiresAt: { gt: new Date() } },
  });
  await db.invitation.update({
    where: { id: active.id },
    data: { consumedAt: new Date() },
  });
  await queueInvitation(appDb, cipher, input);
  assert.equal(
    await db.invitation.count({ where: { organizationId: org.id } }),
    3,
  );
  before = await state();
  await assert.rejects(
    queueInvitation(appDb, cipher, {
      ...input,
      email: "nobody-invites@example.test",
      invitedByAccountId: undefined,
    }),
  );
  await assert.rejects(
    queueInvitation(appDb, cipher, { ...input, organizationId: randomUUID() }),
  );
  await assert.rejects(
    queueInvitation(appDb, cipher, { ...input, email: " \t " }),
  );
  assert.equal(await state(), before);
})()
  .finally(() => Promise.all([db.$disconnect(), appDb.$disconnect()]))
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
