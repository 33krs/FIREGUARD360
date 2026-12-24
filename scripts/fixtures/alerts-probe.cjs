if (process.env.FIREGUARD_TEST_ISOLATED !== "1") {
  throw new Error("An explicitly isolated test database is required");
}
// Fail unless the last line is reached: an event loop that empties early would
// otherwise exit as a success.
process.exitCode = 1;
// The daily alerts job against the real database (S1, S2, S3, S6.1 to S6.4,
// S7): what raises an alert, once per cause and per day even with several
// servers at once, each organization apart, and only the server runs it
// (I-09, the run of the scheduled task; the summary it sends comes later).
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const path = require("node:path");
const console = require("node:console");
const { setTimeout: delay } = require("node:timers/promises");
const root = process.env.RUNTIME_DIR;
const load = (file) => require(path.join(root, file));
const { createDatabaseClient } = load("common/database.js");
const { inOrganization } = load("common/organization-scope.js");
const { organizationsDue, raiseAlerts } = load(
  "modules/alertas/aplicacion/raise.js",
);
const clock = load("common/clock.js");
const { createApp } = load("app.js");

const TODAY = "2031-03-10";
const day = (offset) => {
  const date = new Date(`${TODAY}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + offset);
  return date.toISOString().slice(0, 10);
};
const date = (offset) => new Date(`${day(offset)}T00:00:00Z`);
const asDay = (value) => value.toISOString().slice(0, 10);

const db = createDatabaseClient(process.env.DATABASE_URL);

/** An organization with a place and a category to hang assets from. */
async function organization() {
  const { id } = await db.organization.create({
    data: { name: `alerts ${randomUUID()}` },
  });
  const owned = { organizationId: id };
  const category = await db.category.create({
    data: { ...owned, group: "EppEra", name: "C", nameKey: randomUUID() },
  });
  const place = await db.place.create({
    data: { ...owned, name: "P", nameKey: randomUUID() },
  });
  const asset = async (fields = {}) => {
    const created = await db.asset.create({
      data: {
        ...owned,
        code: randomUUID().slice(0, 12),
        codeKey: randomUUID(),
        name: "A",
        categoryId: category.id,
        placeId: place.id,
        state: "OPERATIVO",
        qrToken: randomUUID(),
        ...fields,
      },
    });
    return created.id;
  };
  return { id, asset };
}

const stored = async (organizationId) =>
  (await db.alert.findMany({ where: { organizationId } }))
    .map((alert) =>
      [
        alert.kind,
        alert.stage,
        alert.assetId,
        alert.subjectId,
        asDay(alert.referenceOn),
        asDay(alert.raisedOn),
      ].join(" "),
    )
    .sort();

const runs = (organizationId) =>
  db.alertRun.count({ where: { organizationId } });

async function detection() {
  const a = await organization();
  const owned = { organizationId: a.id };
  const expiring = await a.asset({ expiryDate: date(10) });
  const expired = await a.asset({ expiryDate: date(-3) });
  // Retired and deleted assets raise nothing.
  await a.asset({
    expiryDate: date(-3),
    state: "DE_BAJA",
    decommissionedOn: date(-30),
    decommissionReason: "worn out",
  });
  await a.asset({ expiryDate: date(-3), deletedAt: new Date() });

  const planned = await a.asset();
  const plans = [];
  for (const name of ["one", "two"]) {
    const plan = await db.maintenancePlan.create({
      data: {
        ...owned,
        name,
        assetId: planned,
        intervalMonths: 6,
        firstDate: date(20),
      },
    });
    plans.push(plan.id);
  }

  const lent = await a.asset();
  const person = await db.person.create({
    data: { ...owned, name: "H", nameKey: randomUUID(), rut: "11111111-1" },
  });
  const movement = await db.movement.create({
    data: {
      ...owned,
      operationId: randomUUID(),
      kind: "ASIGNACION",
      assetId: lent,
      personId: person.id,
      dueOn: date(-1),
      actorAccountId: randomUUID(),
    },
  });
  const loan = await db.assignment.create({
    data: {
      ...owned,
      assetId: lent,
      personId: person.id,
      openedById: movement.id,
      dueOn: date(-1),
    },
  });

  const broken = await a.asset();
  const order = await db.workOrder.create({
    data: { ...owned, assetId: broken, kind: "CORRECTIVA", reason: "torn" },
  });
  const inspection = await db.inspection.create({
    data: {
      ...owned,
      operationId: randomUUID(),
      assetId: broken,
      inspectorAccountId: randomUUID(),
      inspectorRole: "Operador",
      outcome: "REPROBADA",
      results: [{ label: "seam", critical: true, passed: false }],
      correctiveOrderId: order.id,
      inspectedAt: new Date(`${day(-1)}T15:00:00Z`),
    },
  });

  const row = (kind, stage, asset, subject, reference, raised = TODAY) =>
    [kind, stage, asset, subject, reference, raised].join(" ");
  const first = [
    row("VENCIMIENTO", "DIAS_15", expiring, expiring, day(10)),
    row("VENCIMIENTO", "VENCIDO", expired, expired, day(-3)),
    row("MANTENCION", "DIAS_30", planned, plans[0], day(20)),
    row("MANTENCION", "DIAS_30", planned, plans[1], day(20)),
    row("PRESTAMO", "VENCIDO", lent, loan.id, day(-1)),
    row("INSPECCION", "INMEDIATA", broken, inspection.id, day(-1)),
  ].sort();
  return { a, first, expiring, row };
}

/**
 * Several servers at once raise a day exactly once, whatever isolation the
 * database defaults to.
 */
async function concurrently(organizationId) {
  const [{ name }] = await db.$queryRaw`SELECT current_database() AS name`;
  await db.$executeRawUnsafe(
    `ALTER DATABASE "${name}" SET default_transaction_isolation = 'repeatable read'`,
  );
  // New connections take the new default.
  const appDb = createDatabaseClient(process.env.APP_DATABASE_URL);
  try {
    const servers = await Promise.allSettled(
      Array.from({ length: 8 }, () =>
        raiseAlerts(appDb, organizationId, TODAY),
      ),
    );
    assert.deepEqual(
      servers.flatMap(({ reason }) => (reason ? [String(reason)] : [])),
      [],
    );
    return servers.reduce((added, { value }) => added + value, 0);
  } finally {
    await appDb.$disconnect();
    await db.$executeRawUnsafe(
      `ALTER DATABASE "${name}" RESET default_transaction_isolation`,
    );
  }
}

/** Only the server runs the job; creating the app for its routes does not. */
async function server() {
  const c = await organization();
  const expired = await c.asset({ expiryDate: date(-3) });
  // Noon of TODAY in Santiago, whatever the real time is.
  clock.systemClock = () => new Date(`${TODAY}T15:00:00Z`);
  process.env.APP_PUBLIC_URL = "https://app.example.test/";
  process.env.TRUSTED_PROXIES = "127.0.0.1";

  const quiet = await createApp();
  await quiet.listen(0, "127.0.0.1");
  await delay(1000);
  await quiet.close();
  assert.equal(await runs(c.id), 0, "an app that was not asked ran the job");

  const app = await createApp({ scheduledJobs: true });
  await app.listen(0, "127.0.0.1");
  try {
    const end = Date.now() + 30_000;
    while ((await runs(c.id)) === 0) {
      assert.ok(Date.now() < end, "the server never ran the job");
      await delay(50);
    }
  } finally {
    await app.close();
  }
  const alerts = await db.alert.findMany({ where: { organizationId: c.id } });
  assert.deepEqual(
    alerts.map(({ assetId }) => assetId),
    [expired],
  );
}

(async () => {
  const appDb = createDatabaseClient(process.env.APP_DATABASE_URL);
  try {
    const { a, first, expiring, row } = await detection();
    const b = await organization();
    await b.asset({ expiryDate: date(-3) });

    let due = await organizationsDue(appDb, TODAY);
    assert.ok(due.includes(a.id) && due.includes(b.id));

    assert.equal(await concurrently(a.id), first.length);
    assert.deepEqual(await stored(a.id), first);
    assert.equal(await runs(a.id), 1);
    due = await organizationsDue(appDb, TODAY);
    assert.ok(!due.includes(a.id) && due.includes(b.id));
    assert.equal(await raiseAlerts(appDb, a.id, TODAY), 0);

    // A run that fails leaves its day to be done again.
    await db.$executeRawUnsafe('REVOKE INSERT ON "Alert" FROM fireguard_app');
    try {
      await assert.rejects(
        raiseAlerts(appDb, b.id, TODAY),
        /permission denied/,
      );
    } finally {
      await db.$executeRawUnsafe('GRANT INSERT ON "Alert" TO fireguard_app');
    }
    assert.equal(await runs(b.id), 0);
    assert.ok((await organizationsDue(appDb, TODAY)).includes(b.id));
    assert.equal(await raiseAlerts(appDb, b.id, TODAY), 1);

    // The next day the same causes raise nothing; a new stage does.
    assert.equal(await raiseAlerts(appDb, a.id, day(1)), 0);
    assert.equal(await raiseAlerts(appDb, a.id, day(3)), 1);
    assert.deepEqual(
      await stored(a.id),
      [
        ...first,
        row("VENCIMIENTO", "DIAS_7", expiring, expiring, day(10), day(3)),
      ].sort(),
    );
    assert.equal(await runs(a.id), 3);

    // Each organization reaches its own alerts, none without naming one, and
    // the API cannot change or remove them.
    const seen = await inOrganization(appDb, b.id, (tx) =>
      tx.alert.findMany({ select: { organizationId: true } }),
    );
    assert.deepEqual(seen, [{ organizationId: b.id }]);
    for (const table of ["Alert", "AlertRun"]) {
      const [{ count }] = await appDb.$queryRawUnsafe(
        `SELECT count(*)::int AS count FROM "${table}"`,
      );
      assert.equal(count, 0, table);
      await assert.rejects(
        appDb.$executeRawUnsafe(`DELETE FROM "${table}"`),
        /permission denied/,
      );
      await assert.rejects(
        appDb.$executeRawUnsafe(
          `UPDATE "${table}" SET "organizationId" = "organizationId"`,
        ),
        /permission denied/,
      );
    }

    await server();
    console.log("PASS alerts job");
    process.exitCode = 0;
  } finally {
    // The server's run covers every organization of the shared database.
    await db.alertEmail.deleteMany({});
    await db.alert.deleteMany({});
    await db.alertRun.deleteMany({});
    await appDb.$disconnect();
    await db.$disconnect();
  }
})().catch((error) => {
  console.error(error);
});
