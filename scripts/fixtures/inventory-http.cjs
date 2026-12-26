// What the inventory and session probes share: the real application listening on
// loopback, members with sessions, and ways to interleave requests with the
// database. `db` connects as the owner; the application does not.
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const path = require("node:path");
const { setTimeout: sleep } = require("node:timers/promises");
const root = process.env.RUNTIME_DIR;
const { createApp } = require(path.join(root, "app.js"));
const { createSession } = require(
  path.join(root, "modules/identidad/aplicacion/session-service.js"),
);

const ORIGIN = "https://app.example.test";

/** `raw` sends a body as written, `body` as JSON. */
async function withApp(use) {
  process.env.APP_PUBLIC_URL = `${ORIGIN}/`;
  process.env.TRUSTED_PROXIES = "127.0.0.1";
  const app = await createApp();
  await app.listen(0, "127.0.0.1");
  const api = `http://127.0.0.1:${app.getHttpServer().address().port}/api/v1`;
  const call = (
    method,
    route,
    {
      cookie,
      authorization,
      origin = ORIGIN,
      body,
      raw = body !== undefined ? JSON.stringify(body) : undefined,
      type = "application/json",
    } = {},
  ) =>
    globalThis.fetch(`${api}${route}`, {
      method,
      headers: {
        ...(origin && { origin }),
        ...(cookie && { cookie }),
        ...(authorization && { authorization }),
        ...(raw !== undefined && { "content-type": type }),
      },
      body: raw,
    });
  try {
    await use(call, app);
  } finally {
    await app.close();
  }
}

/** A new account, member of the organization with that role, signed in. */
async function newMember(db, organizationId, role) {
  const account = await db.account.create({
    data: { emailCanonical: `${randomUUID()}@example.test` },
  });
  await db.user.create({
    data: { organizationId, accountId: account.id, role },
  });
  const token = await createSession(db, account.id);
  return { id: account.id, cookie: `session=${token}` };
}

/**
 * Until that many queries wait for a lock: who holds it then knows that their
 * requests are inside.
 */
async function waitingOnLock(db, count) {
  const deadline = Date.now() + 3000;
  for (;;) {
    const [{ found }] = await db.$queryRaw`
      SELECT count(*)::int AS found FROM pg_stat_activity
      WHERE wait_event_type = 'Lock'
    `;
    if (found >= count) return;
    assert.ok(Date.now() < deadline, `${found} of ${count} waited`);
    await sleep(20);
  }
}

async function answers(response, status, message) {
  const body = await response.json();
  assert.equal(response.status, status, JSON.stringify(body));
  if (message) assert.equal(body.message, message);
  return body;
}

/** The audit records of one entity, oldest first, without ids and times. */
async function auditOf(db, entityId) {
  const events = await db.auditEvent.findMany({
    where: { entityId },
    orderBy: { createdAt: "asc" },
  });
  return events.map(
    ({
      organizationId,
      actorAccountId,
      action,
      entityType,
      before,
      after,
    }) => ({
      organizationId,
      actorAccountId,
      action,
      entityType,
      before,
      after,
    }),
  );
}

/** Run with one statement slowed or broken by a database trigger. */
async function withTrigger(db, { table, body }, run) {
  await db.$executeRawUnsafe(
    `CREATE FUNCTION injected() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN ${body} END; $$`,
  );
  await db.$executeRawUnsafe(
    `CREATE TRIGGER injected BEFORE INSERT ON "${table}" FOR EACH ROW EXECUTE FUNCTION injected()`,
  );
  try {
    return await run();
  } finally {
    await db.$executeRawUnsafe(`DROP TRIGGER injected ON "${table}"`);
    await db.$executeRawUnsafe(`DROP FUNCTION injected()`);
  }
}

/**
 * Send the other requests while the first one is still inside its transaction,
 * held there by a slow insert of its audit record, its last write.
 */
const overlap = (db, first, ...others) =>
  withTrigger(
    db,
    { table: "AuditEvent", body: "PERFORM pg_sleep(2); RETURN NEW;" },
    async () => {
      const running = first();
      await sleep(500);
      const responses = await Promise.all([
        running,
        ...others.map((request) => request()),
      ]);
      return responses.map((response) => response.status);
    },
  );

/**
 * Hold the organization's lock, let the request reach it and run `meanwhile`
 * before letting go.
 */
async function whileLocked(db, organizationId, meanwhile, request) {
  let pending;
  await db.$transaction(
    async (tx) => {
      await tx.$queryRaw`
        SELECT id FROM "Organization"
        WHERE id = ${organizationId}::uuid FOR NO KEY UPDATE
      `;
      pending = request();
      // Until the request, past the guard, waits for the lock.
      const deadline = Date.now() + 3000;
      for (;;) {
        const [{ waiting }] = await db.$queryRaw`
          SELECT count(*)::int AS waiting FROM pg_stat_activity
          WHERE wait_event_type = 'Lock'
        `;
        if (waiting > 0) break;
        assert.ok(Date.now() < deadline, "nothing waited for the lock");
        await sleep(20);
      }
      await meanwhile(tx);
    },
    { timeout: 10000 },
  );
  return pending;
}

module.exports = {
  ORIGIN,
  answers,
  auditOf,
  newMember,
  overlap,
  waitingOnLock,
  whileLocked,
  withApp,
  withTrigger,
};
