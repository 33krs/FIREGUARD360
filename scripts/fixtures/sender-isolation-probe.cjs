if (process.env.FIREGUARD_TEST_ISOLATED !== "1") {
  throw new Error("An explicitly isolated test database is required");
}
// Fail unless the last line is reached: an event loop that empties early would
// otherwise exit as a success.
process.exitCode = 1;
// Concurrent senders claim without errors whatever isolation the database
// defaults to (S7: the claim ran read committed before).
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const path = require("node:path");
const console = require("node:console");
const root = process.env.RUNTIME_DIR;
const { createDatabaseClient } = require(path.join(root, "common/database.js"));
const { deliverInvitation } = require(
  path.join(root, "modules/organizaciones/aplicacion/invitation-delivery.js"),
);

const db = createDatabaseClient(process.env.DATABASE_URL);

(async () => {
  const [{ name }] = await db.$queryRaw`SELECT current_database() AS name`;
  await db.invitationOutbox.deleteMany({});
  const organization = await db.organization.create({
    data: { name: "isolation" },
  });
  const ids = Array.from({ length: 200 }, () => randomUUID());
  await db.invitation.createMany({
    data: ids.map((id) => ({
      id,
      organizationId: organization.id,
      emailCanonical: `${id}@example.test`,
      role: "Consulta",
      tokenHash: id,
      expiresAt: new Date(Date.now() + 3_600_000),
    })),
  });
  await db.invitationOutbox.createMany({
    data: ids.map((invitationId) => ({
      invitationId,
      encryptedToken: "x",
      nextAttemptAt: new Date(0),
    })),
  });
  await db.$executeRawUnsafe(
    `ALTER DATABASE "${name}" SET default_transaction_isolation = 'repeatable read'`,
  );
  // New connections take the new default.
  const appDb = createDatabaseClient(process.env.APP_DATABASE_URL);
  try {
    let sent = 0;
    const sender = async () => {
      while (
        await deliverInvitation(
          appDb,
          { decrypt: () => "token" },
          { send: async () => void sent++ },
          (message) => message,
          () => {},
        )
      );
    };
    const senders = await Promise.allSettled(Array.from({ length: 8 }, sender));
    assert.deepEqual(
      senders.flatMap(({ reason }) => (reason ? [reason.code] : [])),
      [],
    );
    assert.equal(sent, ids.length);
  } finally {
    await appDb.$disconnect();
    await db.$executeRawUnsafe(
      `ALTER DATABASE "${name}" RESET default_transaction_isolation`,
    );
    await db.invitationOutbox.deleteMany({});
  }
  console.log("PASS sender isolation");
  process.exitCode = 0;
})()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => db.$disconnect());
