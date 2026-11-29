const console = require("node:console");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const path = process.env.RUNTIME_DIR + "/";
const { createDatabaseClient } = require(path + "common/database.js");
// Organization code runs as the API's database user, which row-level security
// restricts; the owner above prepares and checks.
const appDb = createDatabaseClient(process.env.APP_DATABASE_URL);
const { queueInvitation } = require(
  path + "modules/organizaciones/aplicacion/invitation-outbox.js",
);
const { deliverInvitation } = require(
  path + "modules/organizaciones/aplicacion/invitation-delivery.js",
);
const db = createDatabaseClient(process.env.DATABASE_URL);
(async () => {
  const org = await db.organization.create({ data: { name: "test" } });
  const { id: INVITER } = await db.account.create({
    data: { emailCanonical: `${randomUUID()}@example.test` },
  });
  await db.user.create({
    data: { organizationId: org.id, accountId: INVITER, role: "Administrador" },
  });
  const cipher = { encrypt: () => "encrypted", decrypt: () => "secret" };
  await queueInvitation(appDb, cipher, {
    organizationId: org.id,
    email: "a@example.test",
    role: "Consulta",
    invitedByAccountId: INVITER,
  });
  let started;
  const startedPromise = new Promise((r) => (started = r));
  let release;
  const blocked = new Promise((r) => (release = r));
  let sends = 0;
  const mailer = {
    send: async () => {
      sends++;
      started();
      await blocked;
    },
  };
  const message = () => ({
    to: "a@example.test",
    subject: "test",
    text: "test",
  });
  const failures = [];
  const deliver = (sender = mailer) =>
    deliverInvitation(appDb, cipher, sender, message, (failure) =>
      failures.push(failure.reason),
    );
  const first = deliver();
  const second = deliver();
  await startedPromise;
  assert.equal(await Promise.race([first, second]), false);
  const row = await db.invitationOutbox.findFirstOrThrow({
    where: { invitation: { organizationId: org.id } },
  });
  assert.ok(row.claimedAt);
  assert.equal(row.sentAt, null);
  assert.equal(await deliver(), false);
  assert.equal(sends, 1);
  release();
  assert.deepEqual((await Promise.all([first, second])).sort(), [false, true]);
  const final = await db.invitationOutbox.findFirstOrThrow({
    where: { invitation: { organizationId: org.id } },
  });
  assert.ok(final.sentAt);
  assert.equal(final.claimedAt, null);
  assert.equal(final.attempts, 1);
  await queueInvitation(appDb, cipher, {
    organizationId: org.id,
    email: "b@example.test",
    role: "Consulta",
    invitedByAccountId: INVITER,
  });
  const before = new Date();
  assert.equal(
    await deliver({
      send: async () => {
        throw Error("failure");
      },
    }),
    true,
  );
  assert.deepEqual(failures, ["sending failed"]);
  const failed = await db.invitationOutbox.findFirstOrThrow({
    where: {
      invitation: { emailCanonical: "b@example.test", organizationId: org.id },
    },
  });
  assert.equal(failed.claimedAt, null);
  assert.equal(failed.attempts, 1);
  assert.ok(failed.nextAttemptAt > before);
  assert.equal(failed.sentAt, null);
  // The result is recorded even when the database cannot take it right away,
  // past Prisma's 2 s to start and 5 s to finish a transaction: otherwise the
  // same email would go out again.
  const delay = (ms) =>
    new Promise((resolve) => globalThis.setTimeout(resolve, ms));
  const whileBusy = async (email, busy, fails) => {
    await queueInvitation(appDb, cipher, {
      organizationId: org.id,
      email,
      role: "Consulta",
      invitedByAccountId: INVITER,
    });
    const since = new Date();
    let held;
    const processed = await deliver({
      send: async () => {
        held = await busy();
        if (fails) throw Error("failure");
      },
    });
    assert.equal(processed, true);
    await held.done;
    const recorded = await db.invitationOutbox.findFirstOrThrow({
      where: {
        invitation: { emailCanonical: email, organizationId: org.id },
      },
    });
    assert.equal(recorded.claimedAt, null);
    assert.equal(recorded.attempts, 1);
    assert.equal(recorded.sentAt === null, fails);
    if (fails) assert.ok(recorded.nextAttemptAt > since);
  };
  // Every connection of the pool is taken.
  const busyPool = async () => {
    const done = Promise.all(
      Array.from(
        { length: 10 },
        () => appDb.$queryRaw`SELECT pg_sleep(3)::text`,
      ),
    );
    await delay(500);
    return { done };
  };
  // Something else holds the outbox.
  const lockedOutbox = async () => {
    let locked;
    const taken = new Promise((resolve) => (locked = resolve));
    const done = db.$transaction(
      async (tx) => {
        await tx.$executeRawUnsafe(
          'LOCK TABLE "InvitationOutbox" IN EXCLUSIVE MODE',
        );
        locked();
        await tx.$queryRaw`SELECT pg_sleep(6)::text`;
      },
      { timeout: 20_000 },
    );
    await Promise.race([taken, done]);
    return { done };
  };
  await whileBusy("busy@example.test", busyPool, false);
  await whileBusy("locked@example.test", lockedOutbox, true);
  await queueInvitation(appDb, cipher, {
    organizationId: org.id,
    email: "c@example.test",
    role: "Consulta",
    invitedByAccountId: INVITER,
  });
  const pending = await db.invitationOutbox.findFirstOrThrow({
    where: {
      invitation: { emailCanonical: "c@example.test", organizationId: org.id },
    },
  });
  await db.invitationOutbox.update({
    where: { invitationId: pending.invitationId },
    data: { claimedAt: new Date() },
  });
  assert.equal(await deliver(), false);
  const retained = await db.invitationOutbox.findUniqueOrThrow({
    where: { invitationId: pending.invitationId },
  });
  assert.ok(retained.claimedAt);
  assert.equal(retained.sentAt, null);
  for (const email of [
    "expired@example.test",
    "consumed@example.test",
    "future@example.test",
  ]) {
    await queueInvitation(appDb, cipher, {
      organizationId: org.id,
      email,
      role: "Consulta",
      invitedByAccountId: INVITER,
    });
    const invitation = await db.invitation.findFirstOrThrow({
      where: { organizationId: org.id, emailCanonical: email },
    });
    if (email.startsWith("expired"))
      await db.invitation.update({
        where: { id: invitation.id },
        data: { expiresAt: new Date(Date.now() - 1000) },
      });
    if (email.startsWith("consumed"))
      await db.invitation.update({
        where: { id: invitation.id },
        data: { consumedAt: new Date() },
      });
    if (email.startsWith("future"))
      await db.invitationOutbox.update({
        where: { invitationId: invitation.id },
        data: { nextAttemptAt: new Date(Date.now() + 60000) },
      });
  }
  assert.equal(await deliver(), false);
  console.log(
    "PASS concurrency, persistent claim, failure backoff and interrupted claim",
  );
})()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => Promise.all([db.$disconnect(), appDb.$disconnect()]));
