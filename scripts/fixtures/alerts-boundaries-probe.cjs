if (process.env.FIREGUARD_TEST_ISOLATED !== "1") {
  throw new Error("An explicitly isolated test database is required");
}
// Fail unless the last line is reached: an event loop that empties early would
// otherwise exit as a success.
process.exitCode = 1;
// What must not raise an alert (S2, S7), one run per day (S6.2) and that the
// real server, main.js, runs the job (S1).
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const { randomUUID } = require("node:crypto");
const net = require("node:net");
const path = require("node:path");
const console = require("node:console");
const { setTimeout: delay } = require("node:timers/promises");
const root = process.env.RUNTIME_DIR;
const { createDatabaseClient } = require(path.join(root, "common/database.js"));
const { raiseAlerts } = require(
  path.join(root, "modules/alertas/aplicacion/raise.js"),
);

const TODAY = "2031-03-10";
const day = (offset) => {
  const date = new Date(`${TODAY}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + offset);
  return date.toISOString().slice(0, 10);
};
const date = (offset) => new Date(`${day(offset)}T00:00:00Z`);

const db = createDatabaseClient(process.env.DATABASE_URL);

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
  const person = await db.person.create({
    data: { ...owned, name: "H", nameKey: randomUUID(), rut: "11111111-1" },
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
  const movement = (assetId, fields) =>
    db.movement.create({
      data: {
        ...owned,
        operationId: randomUUID(),
        assetId,
        actorAccountId: randomUUID(),
        ...fields,
      },
    });
  /** A loan committed for a day, returned or not. */
  const lend = async (dueOn, { returned = false, fields = {} } = {}) => {
    const assetId = await asset(fields);
    const opened = await movement(assetId, {
      kind: "ASIGNACION",
      personId: person.id,
      dueOn,
    });
    const loan = await db.assignment.create({
      data: {
        ...owned,
        assetId,
        personId: person.id,
        openedById: opened.id,
        dueOn,
      },
    });
    if (!returned) return loan.id;
    const closed = await movement(assetId, {
      kind: "DEVOLUCION",
      fromPlaceId: place.id,
      toPlaceId: place.id,
    });
    await db.assignment.update({
      where: { id: loan.id },
      data: { closedById: closed.id },
    });
    return loan.id;
  };
  /** A failed inspection, its corrective order left in the status given. */
  const inspect = async (inspectedAt, status = "ABIERTA", fields = {}) => {
    const assetId = await asset(fields);
    const order = await db.workOrder.create({
      data: { ...owned, assetId, kind: "CORRECTIVA", reason: "torn" },
    });
    const inspection = await db.inspection.create({
      data: {
        ...owned,
        operationId: randomUUID(),
        assetId,
        inspectorAccountId: randomUUID(),
        inspectorRole: "Operador",
        outcome: "REPROBADA",
        results: [{ label: "seam", critical: true, passed: false }],
        correctiveOrderId: order.id,
        inspectedAt,
      },
    });
    if (status !== "ABIERTA")
      await db.workOrder.update({
        where: { id: order.id },
        data: {
          status,
          closedAt: new Date(),
          closedByAccountId: randomUUID(),
          ...(status === "REALIZADA" && { doneOn: date(-1) }),
        },
      });
    return inspection.id;
  };
  return { id, asset, lend, inspect };
}

async function exclusions(appDb) {
  const o = await organization();
  await o.lend(date(-5), { returned: true });
  await o.lend(date(0));
  await o.inspect(new Date(`${day(-2)}T15:00:00Z`), "REALIZADA");
  await o.inspect(new Date(`${day(-2)}T15:00:00Z`), "ANULADA");
  // Nothing about a retired or deleted asset warns: not its loan nor its
  // failure.
  const retired = {
    state: "DE_BAJA",
    decommissionedOn: date(-30),
    decommissionReason: "worn out",
  };
  for (const fields of [retired, { deletedAt: new Date() }]) {
    await o.lend(date(-5), { fields });
    await o.inspect(new Date(`${day(-1)}T15:00:00Z`), "ABIERTA", fields);
  }
  // 23:30 of two days before in Santiago, already the next day in UTC.
  const open = await o.inspect(new Date(`${day(-1)}T02:30:00Z`));

  await raiseAlerts(appDb, o.id, TODAY);
  const alerts = await db.alert.findMany({ where: { organizationId: o.id } });
  assert.deepEqual(
    alerts.map(({ kind, subjectId, referenceOn }) => [
      kind,
      subjectId,
      referenceOn.toISOString().slice(0, 10),
    ]),
    [["INSPECCION", open, day(-2)]],
  );
}

/**
 * A critical failure resolved before the run is still told, once (S8): made
 * since the last run, or since yesterday on the first one.
 */
async function resolvedFailures(appDb) {
  const o = await organization();
  const at = (offset) => new Date(`${day(offset)}T15:00:00Z`);
  const told = async () =>
    (await db.alert.findMany({ where: { organizationId: o.id } }))
      .map(({ subjectId }) => subjectId)
      .sort();

  const done = await o.inspect(at(-1), "REALIZADA");
  const annulled = await o.inspect(at(-1), "ANULADA");
  await o.inspect(at(-2), "REALIZADA");
  // Still open, however old.
  const open = await o.inspect(at(-10));
  assert.equal(await raiseAlerts(appDb, o.id, TODAY), 3);
  assert.deepEqual(await told(), [done, annulled, open].sort());

  // Resolved after that run, with the server off for some days.
  const later = await o.inspect(at(2), "REALIZADA");
  assert.equal(await raiseAlerts(appDb, o.id, day(5)), 1);
  assert.deepEqual(await told(), [done, annulled, open, later].sort());
}

/** A cause that appears after the run of a day waits for the next one. */
async function oncePerDay(appDb) {
  const o = await organization();
  await o.asset({ expiryDate: date(-1) });
  assert.equal(await raiseAlerts(appDb, o.id, TODAY), 1);
  await o.asset({ expiryDate: date(-1) });
  assert.equal(await raiseAlerts(appDb, o.id, TODAY), 0);
  assert.equal(await raiseAlerts(appDb, o.id, day(1)), 1);
}

const freePort = () =>
  new Promise((resolve) => {
    const server = net.createServer();
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });

async function mainRunsTheJob() {
  const o = await organization();
  await o.asset({ expiryDate: date(-1) });
  const port = await freePort();
  // main.js with the clock at noon of TODAY in Santiago.
  const clock = JSON.stringify(path.join(root, "common/clock.js"));
  const main = JSON.stringify(path.join(root, "main.js"));
  const server = spawn(
    process.execPath,
    [
      "-e",
      `require(${clock}).systemClock = () => new Date("${TODAY}T15:00:00Z"); require(${main});`,
    ],
    {
      env: {
        ...process.env,
        APP_PUBLIC_URL: "https://app.example.test/",
        TRUSTED_PROXIES: "127.0.0.1",
        HOST: "127.0.0.1",
        PORT: String(port),
      },
      stdio: "inherit",
    },
  );
  const exited = new Promise((resolve) => server.once("exit", resolve));
  try {
    const end = Date.now() + 20_000;
    while (
      (await db.alertRun.count({ where: { organizationId: o.id } })) === 0
    ) {
      assert.ok(Date.now() < end, "main.js never ran the job");
      await delay(50);
    }
    server.kill("SIGTERM");
    assert.equal(await exited, 0);
  } finally {
    server.kill("SIGKILL");
  }
}

(async () => {
  const appDb = createDatabaseClient(process.env.APP_DATABASE_URL);
  try {
    await exclusions(appDb);
    await resolvedFailures(appDb);
    await oncePerDay(appDb);
    await mainRunsTheJob();
    console.log("PASS alerts boundaries");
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
