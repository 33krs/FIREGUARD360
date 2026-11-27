if (process.env.FIREGUARD_TEST_ISOLATED !== "1") {
  throw new Error("An explicitly isolated test database is required");
}
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const path = require("node:path");
const root = process.env.RUNTIME_DIR;
const { createDatabaseClient } = require(path.join(root, "database.js"));
const { recordAudit } = require(path.join(root, "audit.js"));

const APPEND_ONLY = /AuditEvent is append-only/;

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
  } finally {
    await db.$disconnect();
  }
})().catch((error) => {
  require("node:console").error(error);
  process.exitCode = 1;
});
