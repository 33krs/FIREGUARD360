const { setTimeout } = require("node:timers");
const { randomUUID } = require("node:crypto");
const assert = require("node:assert/strict");
const path = require("node:path");
const { createDatabaseClient } = require(
  path.join(process.env.RUNTIME_DIR, "common/database.js"),
);
const { createSession, authenticateSession } = require(
  path.join(
    process.env.RUNTIME_DIR,
    "modules/identidad/aplicacion/session-service.js",
  ),
);
const { digestSessionToken } = require(
  path.join(
    process.env.RUNTIME_DIR,
    "modules/identidad/dominio/session-token.js",
  ),
);
const db = createDatabaseClient(process.env.DATABASE_URL);
(async () => {
  const account = await db.account.create({
    data: { emailCanonical: `${randomUUID()}@example.test` },
  });
  const token = await createSession(db, account.id);
  const row = await db.session.findUniqueOrThrow({
    where: { tokenHash: digestSessionToken(token) },
  });
  assert.notEqual(row.tokenHash, token);
  assert.equal(await authenticateSession(db, "invalid"), null);
  let unlock;
  let locked;
  const ready = new Promise((resolve) => {
    locked = resolve;
  });
  const gate = new Promise((resolve) => {
    unlock = resolve;
  });
  const holder = db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "Session" WHERE id = ${row.id}::uuid FOR UPDATE`;
    await tx.session.update({
      where: { id: row.id },
      data: { createdAt: new Date(0), lastActiveAt: new Date(0) },
    });
    locked();
    await gate;
  });
  await ready;
  let settled = false;
  const attempt = authenticateSession(db, token).then((value) => {
    settled = true;
    return value;
  });
  await new Promise((resolve) => setTimeout(resolve, 200));
  assert.equal(settled, false, "authentication must wait for row lock");
  unlock();
  await holder;
  assert.equal(await attempt, null);
  const expired = await db.session.findUniqueOrThrow({ where: { id: row.id } });
  assert.equal(expired.lastActiveAt.getTime(), 0);
  assert.equal(await authenticateSession(db, token), null);
  await db.session.delete({ where: { id: row.id } });
  assert.equal(await authenticateSession(db, token), null);
})()
  .catch((error) => {
    require("node:console").error(error);
    process.exitCode = 1;
  })
  .finally(() => db.$disconnect());
