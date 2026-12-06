const test = require("node:test");
const assert = require("node:assert/strict");
const {
  fakeDatabase,
  load,
  plain,
} = require("../scripts/fixtures/inventory-load.cjs");

const MODULE = "modules/mantenciones";
const { canonicalOrganizationId } = load("common/organization-scope.ts", {
  "../generated/prisma/client": { Prisma: {} },
});
const dates = load(`${MODULE}/dominio/dates.ts`);
const orderDomain = load(`${MODULE}/dominio/order.ts`, {
  "node:buffer": require("node:buffer"),
  "./dates": dates,
});
const dueDomain = load(`${MODULE}/dominio/due.ts`, { "./dates": dates });
const refusals = load(`${MODULE}/aplicacion/refusals.ts`);

class NotAMaintenanceManager extends Error {}

const CATEGORY = "11111111-1111-4111-8111-111111111111";
const ASSET = "22222222-2222-4222-8222-222222222221";
const OTHER = "22222222-2222-4222-8222-222222222222";
const RETIRED = "22222222-2222-4222-8222-222222222223";
const DELETED = "22222222-2222-4222-8222-222222222224";
const FOREIGN = "22222222-2222-4222-8222-222222222225";
const UNCOVERED = "22222222-2222-4222-8222-222222222226";
const PLAN = "33333333-3333-4333-8333-333333333331";
const ARCHIVED = "33333333-3333-4333-8333-333333333332";
const FOREIGN_PLAN = "33333333-3333-4333-8333-333333333333";
const SINGLE = "33333333-3333-4333-8333-333333333334";
const NOW = new Date("2026-12-05T12:00:00.000Z");
const clock = () => NOW;
const actor = { organizationId: "org-1", actorAccountId: "account-1" };

const asset = (id, record = {}, organizationId = "org-1") => ({
  id,
  organizationId,
  code: `C-${id.slice(-1)}`,
  name: `Asset ${id.slice(-1)}`,
  categoryId: CATEGORY,
  state: "OPERATIVO",
  deletedAt: null,
  ...record,
});
const plan = (id, record = {}, organizationId = "org-1") => ({
  id,
  organizationId,
  name: `Plan ${id.slice(-1)}`,
  categoryId: CATEGORY,
  assetId: null,
  intervalMonths: 6,
  intervalDays: null,
  firstDate: new Date("2026-03-31T00:00:00.000Z"),
  active: true,
  ...record,
});
/** An order as the database holds it. */
const stored = (id, record = {}, organizationId = "org-1") => ({
  id,
  organizationId,
  assetId: ASSET,
  kind: "CORRECTIVA",
  planId: null,
  reason: "Pierde presión",
  status: "ABIERTA",
  doneOn: null,
  openedAt: new Date("2026-12-01T10:00:00.000Z"),
  openedByAccountId: "account-9",
  closedAt: null,
  closedByAccountId: null,
  ...record,
});

function service({ orders = [], assets = [], inspections = [] } = {}) {
  const fake = fakeDatabase(
    {
      workOrder: orders,
      inspection: inspections,
      maintenancePlan: [
        plan(PLAN),
        plan(ARCHIVED, { active: false }),
        plan(FOREIGN_PLAN, {}, "org-2"),
        plan(SINGLE, { categoryId: null, assetId: UNCOVERED }),
      ],
      asset: [
        asset(ASSET),
        asset(OTHER),
        asset(RETIRED, { state: "DE_BAJA" }),
        asset(DELETED, { deletedAt: new Date(0) }),
        asset(FOREIGN, {}, "org-2"),
        asset(UNCOVERED, {
          categoryId: "99999999-9999-4999-8999-999999999999",
        }),
        ...assets,
      ],
    },
    // What the database fills in by itself.
    {
      workOrder: () => ({
        planId: null,
        reason: null,
        status: "ABIERTA",
        doneOn: null,
        openedAt: new Date(NOW),
        closedAt: null,
        closedByAccountId: null,
      }),
    },
  );
  const { log } = fake;
  const state = { manages: true };
  const scope = {
    ...fake.modules["../../../common/organization-scope"],
    canonicalOrganizationId,
  };
  const organizaciones = {
    NotAMaintenanceManager,
    lockOrganization: async (_tx, organizationId) => {
      log.push(["lock", organizationId]);
    },
    assertStillManagesMaintenance: async (_tx, organizationId, accountId) => {
      log.push(["recheck", organizationId, accountId]);
      if (!state.manages) throw new NotAMaintenanceManager();
    },
  };
  const records = load(`${MODULE}/aplicacion/records.ts`, {
    "../../../common/organization-scope": scope,
  });
  const shared = {
    ...fake.modules,
    "../../../common/organization-scope": scope,
    "../../../common/clock": load("common/clock.ts"),
    "../../organizaciones": organizaciones,
    "./refusals": refusals,
    "./records": records,
    "../dominio/dates": dates,
  };
  const ordersModule = load(`${MODULE}/aplicacion/orders.ts`, {
    ...shared,
    "../dominio/due": dueDomain,
    "../dominio/order": orderDomain,
  });
  const stateModule = load(`${MODULE}/aplicacion/state.ts`, {
    ...shared,
    "../dominio/order": orderDomain,
  });
  const dueModule = load(`${MODULE}/aplicacion/due.ts`, {
    ...shared,
    "../dominio/due": dueDomain,
  });
  return { ...fake, ...ordersModule, ...stateModule, ...dueModule, state, log };
}

const steps = (log) => log.map(([step]) => step);
const stateOf = (tables, id) => tables.asset.find((row) => row.id === id).state;
const corrective = (record = {}) => ({
  kind: "corrective",
  assetId: ASSET,
  reason: "  Pierde presión ",
  ...record,
});
const preventive = (record = {}) => ({
  kind: "preventive",
  assetId: ASSET,
  planId: PLAN,
  ...record,
});
const refused = (reason, message) => (error) =>
  error instanceof refusals.MaintenanceRefused &&
  error.reason === reason &&
  error.message === message;

test("S2, S7.7: a corrective order is opened by hand, and the asset is in maintenance while it is open", async () => {
  const { db, createOrder, tables, audit, log, transactions } = service();
  const made = await createOrder(
    db,
    { ...actor, fields: { ...corrective(), status: "REALIZADA" } },
    clock,
  );
  assert.deepEqual(plain(made), {
    id: "new-1",
    kind: "corrective",
    status: "open",
    assetId: ASSET,
    assetCode: "C-1",
    assetName: "Asset 1",
    planId: null,
    planName: null,
    reason: "Pierde presión",
    doneOn: null,
    openedAt: "2026-12-05T12:00:00.000Z",
    closedAt: null,
  });
  assert.deepEqual(plain(tables.workOrder), [
    {
      id: "new-1",
      organizationId: "org-1",
      assetId: ASSET,
      kind: "CORRECTIVA",
      planId: null,
      reason: "Pierde presión",
      status: "ABIERTA",
      doneOn: null,
      openedAt: "2026-12-05T12:00:00.000Z",
      openedByAccountId: "account-1",
      closedAt: null,
      closedByAccountId: null,
    },
  ]);
  assert.equal(stateOf(tables, ASSET), "EN_MANTENCION");
  // The audit holds identifiers and the state, never the reason.
  assert.deepEqual(audit, [
    {
      organizationId: "org-1",
      actorAccountId: "account-1",
      action: "work_order.opened",
      entityId: "new-1",
      after: {
        assetId: ASSET,
        kind: "CORRECTIVA",
        planId: null,
        assetState: "EN_MANTENCION",
      },
    },
  ]);
  assert.deepEqual(steps(log).slice(0, 5), [
    "lock",
    "recheck",
    "asset.findFirst",
    "workOrder.create",
    "asset.update",
  ]);
  assert.deepEqual(plain(transactions), [
    { isolationLevel: "ReadCommitted", maxWait: 60000, timeout: 60000 },
  ]);
});

test("S7.7: an asset already in maintenance is not changed again, and who holds it does not matter", async () => {
  const { db, createOrder, tables, log } = service({
    orders: [stored("o1")],
    assets: [],
  });
  tables.asset.find(({ id }) => id === ASSET).state = "EN_MANTENCION";
  await createOrder(db, { ...actor, fields: corrective() }, clock);
  assert.equal(tables.workOrder.length, 2);
  assert.ok(!steps(log).includes("asset.update"));
  // The state of an asset and who has it are independent: no assignment is
  // read, and the fake database has no table for them.
  assert.ok(!steps(log).some((step) => step.startsWith("assignment")));
});

test("S2, S7.2: a preventive order is for a plan that covers the asset", async () => {
  const { db, createOrder, tables, audit } = service();
  const made = await createOrder(db, { ...actor, fields: preventive() }, clock);
  assert.equal(made.kind, "preventive");
  assert.equal(made.planId, PLAN);
  assert.equal(made.planName, "Plan 1");
  assert.equal(made.reason, null);
  assert.equal(tables.workOrder[0].kind, "PREVENTIVA");
  assert.equal(tables.workOrder[0].planId, PLAN);
  assert.equal(stateOf(tables, ASSET), "EN_MANTENCION");
  assert.equal(audit[0].after.planId, PLAN);
  assert.equal(audit[0].after.kind, "PREVENTIVA");
  // A plan of one asset covers that asset, whatever its category.
  const single = await createOrder(
    db,
    { ...actor, fields: preventive({ planId: SINGLE, assetId: UNCOVERED }) },
    clock,
  );
  assert.equal(single.assetId, UNCOVERED);
});

test("S2: what an order cannot be made for is refused, and nothing changes", async () => {
  const { db, createOrder, tables, audit } = service();
  const attempt = (fields) => createOrder(db, { ...actor, fields }, clock);
  for (const [fields, refusal] of [
    [corrective({ assetId: FOREIGN }), refusals.MaintenanceAssetNotFound],
    [corrective({ assetId: DELETED }), refusals.MaintenanceAssetNotFound],
    [
      corrective({ assetId: "99999999-9999-4999-8999-999999999999" }),
      refusals.MaintenanceAssetNotFound,
    ],
    [preventive({ planId: FOREIGN_PLAN }), refusals.PlanNotFound],
    [
      preventive({ planId: "99999999-9999-4999-8999-999999999999" }),
      refusals.PlanNotFound,
    ],
  ])
    await assert.rejects(attempt(fields), refusal, JSON.stringify(fields));
  await assert.rejects(
    attempt(corrective({ assetId: RETIRED })),
    refused(
      "asset_decommissioned",
      "A decommissioned asset has no maintenance",
    ),
  );
  await assert.rejects(
    attempt(preventive({ planId: ARCHIVED })),
    refused("plan_archived", "An archived plan takes no orders"),
  );
  await assert.rejects(
    attempt(preventive({ assetId: UNCOVERED })),
    refused("asset_not_covered", "The plan does not cover the asset"),
  );
  assert.deepEqual(tables.workOrder, []);
  assert.deepEqual(audit, []);
  assert.equal(stateOf(tables, ASSET), "OPERATIVO");
});

test("S7.2: a maintenance already done is recorded as carried out, on a past day, and leaves the state as it is", async () => {
  const { db, createOrder, tables, audit, log } = service();
  const made = await createOrder(
    db,
    { ...actor, fields: preventive({ doneOn: "2026-06-30" }) },
    clock,
  );
  assert.equal(made.status, "done");
  assert.equal(made.doneOn, "2026-06-30");
  assert.equal(made.closedAt, "2026-12-05T12:00:00.000Z");
  const [row] = tables.workOrder;
  assert.equal(row.status, "REALIZADA");
  assert.equal(row.doneOn.toISOString(), "2026-06-30T00:00:00.000Z");
  assert.equal(row.closedAt.toISOString(), "2026-12-05T12:00:00.000Z");
  assert.equal(row.closedByAccountId, "account-1");
  assert.equal(row.openedByAccountId, "account-1");
  // It was never open: no state changes, and the record is the one of an order
  // carried out.
  assert.equal(stateOf(tables, ASSET), "OPERATIVO");
  assert.ok(!steps(log).includes("asset.update"));
  assert.deepEqual(audit, [
    {
      organizationId: "org-1",
      actorAccountId: "account-1",
      action: "work_order.done",
      entityId: "new-1",
      after: {
        assetId: ASSET,
        kind: "PREVENTIVA",
        planId: PLAN,
        assetState: "OPERATIVO",
        doneOn: "2026-06-30",
      },
    },
  ]);
});

test("S7.2: a maintenance carried out on an asset already in maintenance leaves it there", async () => {
  const { db, createOrder, tables } = service({ orders: [stored("o1")] });
  tables.asset.find(({ id }) => id === ASSET).state = "EN_MANTENCION";
  await createOrder(
    db,
    { ...actor, fields: corrective({ doneOn: "2026-12-01" }) },
    clock,
  );
  assert.equal(stateOf(tables, ASSET), "EN_MANTENCION");
});

test("S2: the day carried out is a past day or today in America/Santiago, never a future one", async () => {
  const { db, createOrder, transactions, tables } = service();
  const at = (instant) => () => new Date(instant);
  // 02:00 UTC on the 5th is still the 4th there.
  await createOrder(
    db,
    { ...actor, fields: corrective({ doneOn: "2026-12-04" }) },
    at("2026-12-05T02:00:00Z"),
  );
  await assert.rejects(
    createOrder(
      db,
      { ...actor, fields: corrective({ doneOn: "2026-12-05" }) },
      at("2026-12-05T02:00:00Z"),
    ),
    refusals.InvalidMaintenance,
  );
  assert.equal(tables.workOrder.length, 1);
  assert.equal(transactions.length, 1);
  await createOrder(
    db,
    { ...actor, fields: corrective({ doneOn: "2026-12-05" }) },
    at("2026-12-05T03:00:00Z"),
  );
  assert.equal(tables.workOrder.length, 2);
});

test("S2: a request that cannot be read opens no transaction", async () => {
  const { db, createOrder, completeOrder, transactions } = service();
  for (const fields of [
    {},
    { kind: "other", assetId: ASSET },
    corrective({ reason: "" }),
    corrective({ assetId: "nope" }),
    corrective({ doneOn: "2026-02-30" }),
    preventive({ planId: undefined }),
    preventive({ doneOn: "2027-01-01" }),
  ])
    await assert.rejects(
      createOrder(db, { ...actor, fields }, clock),
      refusals.InvalidMaintenance,
      JSON.stringify(fields),
    );
  for (const fields of [
    { doneOn: "2026-02-30" },
    { doneOn: 5 },
    { doneOn: "2026-12-06" },
  ])
    await assert.rejects(
      completeOrder(db, { ...actor, orderId: "o1", fields }, clock),
      refusals.InvalidMaintenance,
    );
  assert.deepEqual(transactions, []);
});

test("S8: someone who lost the permission meanwhile opens, closes and cancels nothing", async () => {
  const { db, createOrder, completeOrder, cancelOrder, state, tables, audit } =
    service({ orders: [stored("o1")] });
  state.manages = false;
  await assert.rejects(
    createOrder(db, { ...actor, fields: corrective() }, clock),
    NotAMaintenanceManager,
  );
  await assert.rejects(
    completeOrder(db, { ...actor, orderId: "o1", fields: {} }, clock),
    NotAMaintenanceManager,
  );
  await assert.rejects(
    cancelOrder(db, { ...actor, orderId: "o1" }, clock),
    NotAMaintenanceManager,
  );
  assert.equal(tables.workOrder.length, 1);
  assert.equal(tables.workOrder[0].status, "ABIERTA");
  assert.deepEqual(audit, []);
});

test("S2, S7.7: carrying out the last open order puts the asset back in operation", async () => {
  const { db, completeOrder, tables, audit, log } = service({
    orders: [stored("o1")],
  });
  tables.asset.find(({ id }) => id === ASSET).state = "EN_MANTENCION";
  const done = await completeOrder(
    db,
    { ...actor, orderId: "o1", fields: { doneOn: "2026-12-03", state: "x" } },
    clock,
  );
  assert.equal(done.status, "done");
  assert.equal(done.doneOn, "2026-12-03");
  assert.equal(done.closedAt, "2026-12-05T12:00:00.000Z");
  assert.equal(stateOf(tables, ASSET), "OPERATIVO");
  const [row] = tables.workOrder;
  assert.equal(row.status, "REALIZADA");
  assert.equal(row.closedByAccountId, "account-1");
  assert.deepEqual(audit, [
    {
      organizationId: "org-1",
      actorAccountId: "account-1",
      action: "work_order.done",
      entityId: "o1",
      after: {
        assetId: ASSET,
        kind: "CORRECTIVA",
        planId: null,
        assetState: "OPERATIVO",
        doneOn: "2026-12-03",
      },
    },
  ]);
  assert.deepEqual(steps(log).slice(0, 3), [
    "lock",
    "recheck",
    "workOrder.findFirst",
  ]);
});

test("S7.7: while another order of the asset is open, it stays in maintenance", async () => {
  const { db, completeOrder, cancelOrder, tables } = service({
    orders: [stored("o1"), stored("o2"), stored("o3", { assetId: OTHER })],
  });
  for (const id of [ASSET, OTHER])
    tables.asset.find((row) => row.id === id).state = "EN_MANTENCION";
  await completeOrder(db, { ...actor, orderId: "o1", fields: {} }, clock);
  assert.equal(stateOf(tables, ASSET), "EN_MANTENCION");
  // The other asset's order does not hold this one in maintenance.
  await cancelOrder(db, { ...actor, orderId: "o2" }, clock);
  assert.equal(stateOf(tables, ASSET), "OPERATIVO");
  assert.equal(stateOf(tables, OTHER), "EN_MANTENCION");
});

test("S7.2: an order carried out with no day is carried out today in America/Santiago", async () => {
  const { db, completeOrder, tables } = service({ orders: [stored("o1")] });
  await completeOrder(
    db,
    { ...actor, orderId: "o1", fields: {} },
    () => new Date("2026-12-05T02:00:00Z"),
  );
  assert.equal(
    tables.workOrder[0].doneOn.toISOString(),
    "2026-12-04T00:00:00.000Z",
  );
});

test("S7.2: a cancelled order carries no day, and puts the asset back in operation like a carried out one", async () => {
  const { db, cancelOrder, tables, audit } = service({
    orders: [stored("o1", { kind: "PREVENTIVA", planId: PLAN, reason: null })],
  });
  tables.asset.find(({ id }) => id === ASSET).state = "EN_MANTENCION";
  const cancelled = await cancelOrder(db, { ...actor, orderId: "o1" }, clock);
  assert.equal(cancelled.status, "cancelled");
  assert.equal(cancelled.doneOn, null);
  assert.equal(cancelled.closedAt, "2026-12-05T12:00:00.000Z");
  const [row] = tables.workOrder;
  assert.equal(row.status, "ANULADA");
  assert.equal(row.doneOn, null);
  assert.equal(row.closedByAccountId, "account-1");
  assert.equal(stateOf(tables, ASSET), "OPERATIVO");
  assert.deepEqual(audit, [
    {
      organizationId: "org-1",
      actorAccountId: "account-1",
      action: "work_order.cancelled",
      entityId: "o1",
      after: {
        assetId: ASSET,
        kind: "PREVENTIVA",
        planId: PLAN,
        assetState: "OPERATIVO",
      },
    },
  ]);
});

test("S7.2: a closed order is final, and one of another organization is not found", async () => {
  const { db, completeOrder, cancelOrder, readOrder, tables, audit } = service({
    orders: [
      stored("done", {
        status: "REALIZADA",
        doneOn: new Date(0),
        closedAt: new Date(0),
        closedByAccountId: "a",
      }),
      stored("cancelled", {
        status: "ANULADA",
        closedAt: new Date(0),
        closedByAccountId: "a",
      }),
      stored("foreign", {}, "org-2"),
    ],
  });
  for (const orderId of ["done", "cancelled"]) {
    for (const act of [
      () => completeOrder(db, { ...actor, orderId, fields: {} }, clock),
      () => cancelOrder(db, { ...actor, orderId }, clock),
    ])
      await assert.rejects(
        act(),
        refused("order_closed", "The order is already closed"),
      );
  }
  for (const orderId of ["foreign", "none"]) {
    await assert.rejects(
      completeOrder(db, { ...actor, orderId, fields: {} }, clock),
      refusals.OrderNotFound,
    );
    await assert.rejects(
      cancelOrder(db, { ...actor, orderId }, clock),
      refusals.OrderNotFound,
    );
    await assert.rejects(
      readOrder(db, "org-1", orderId),
      refusals.OrderNotFound,
    );
  }
  assert.equal(tables.workOrder[0].status, "REALIZADA");
  assert.equal(tables.workOrder[1].status, "ANULADA");
  assert.deepEqual(audit, []);
  assert.equal((await readOrder(db, "org-1", "done")).status, "done");
});

test("S7.1, S7.2: a preventive order carried out moves the day the plan is due, and a cancelled one does not", async () => {
  const { db, createOrder, completeOrder, cancelOrder, listDue } = service();
  const dueOn = async () =>
    plain(
      (await listDue(db, "org-1", clock))
        .filter(({ planId, assetId }) => planId === PLAN && assetId === ASSET)
        .map(({ dueOn: day, lastDoneOn }) => [day, lastDoneOn]),
    );
  assert.deepEqual(await dueOn(), [["2026-03-31", null]]);
  const open = await createOrder(db, { ...actor, fields: preventive() }, clock);
  assert.deepEqual(await dueOn(), [["2026-03-31", null]]);
  await cancelOrder(db, { ...actor, orderId: open.id }, clock);
  assert.deepEqual(await dueOn(), [["2026-03-31", null]]);
  await createOrder(
    db,
    { ...actor, fields: preventive({ doneOn: "2026-08-31" }) },
    clock,
  );
  assert.deepEqual(await dueOn(), [["2027-02-28", "2026-08-31"]]);
  const again = await createOrder(
    db,
    { ...actor, fields: preventive() },
    clock,
  );
  await completeOrder(
    db,
    { ...actor, orderId: again.id, fields: { doneOn: "2026-11-30" } },
    clock,
  );
  assert.deepEqual(await dueOn(), [["2027-05-30", "2026-11-30"]]);
});

test("S2: the orders are listed newest first, a page at a time, with what they are for", async () => {
  const many = Array.from({ length: 51 }, (_, at) =>
    stored(`44444444-4444-4444-8444-${String(at).padStart(12, "0")}`, {
      openedAt: new Date(Date.UTC(2026, 0, 1, 0, 0, 51 - at)),
      ...(at % 2 && { kind: "PREVENTIVA", planId: PLAN, reason: null }),
    }),
  );
  const { db, listOrders, log } = service({ orders: many });
  const page = await listOrders(db, "org-1", {
    status: "open",
    assetId: ASSET,
    other: "ignored",
  });
  assert.equal(page.orders.length, 50);
  assert.equal(page.orders[0].id, many[0].id);
  assert.equal(page.orders[0].assetCode, "C-1");
  assert.equal(page.orders[1].planName, "Plan 1");
  const query = log.find(([step]) => step === "workOrder.findMany")[1];
  assert.deepEqual(query.where, { status: "ABIERTA", assetId: ASSET });
  assert.deepEqual(query.orderBy, [{ openedAt: "desc" }, { id: "desc" }]);
  // One more than the page tells whether there is a next one.
  assert.equal(query.take, 51);
  // The next page starts after the last of this one.
  const cursor = orderDomain.decodeCursor(page.nextCursor);
  assert.equal(cursor.id, many[49].id);
  assert.equal(cursor.openedAt.toISOString(), many[49].openedAt.toISOString());
});

test("S2: the orders of a plan are listed by its identifier", async () => {
  const { db, listOrders } = service({
    orders: [
      stored("o1", { kind: "PREVENTIVA", planId: PLAN, reason: null }),
      stored("o2"),
    ],
  });
  const page = await listOrders(db, "org-1", { planId: PLAN });
  assert.deepEqual(plain(page.orders.map(({ id }) => id)), ["o1"]);
});

test("S2: the last page has no next one, and the list is of the organization only", async () => {
  const { db, listOrders } = service({
    orders: [stored("o1"), stored("o2", {}, "org-2")],
  });
  const page = await listOrders(db, "org-1", {});
  assert.deepEqual(plain(page.orders.map(({ id }) => id)), ["o1"]);
  assert.equal(page.nextCursor, null);
});

test("S2: a cursor continues the list after the order it names", async () => {
  const { db, listOrders, log } = service({ orders: [stored("o1")] });
  const at = new Date("2026-12-01T10:00:00.000Z");
  const id = "44444444-4444-4444-8444-444444444441";
  await listOrders(db, "org-1", { cursor: orderDomain.encodeCursor(at, id) });
  const { where } = log.find(([step]) => step === "workOrder.findMany")[1];
  assert.deepEqual(where.AND, [
    {
      OR: [
        { openedAt: { lt: at.toISOString() } },
        { openedAt: at.toISOString(), id: { lt: id } },
      ],
    },
  ]);
});

test("S2: a query that cannot be read opens no transaction", async () => {
  const { db, listOrders, transactions } = service();
  for (const query of [
    { status: "nope" },
    { status: ["open"] },
    { assetId: "x" },
    { cursor: "x" },
  ])
    await assert.rejects(
      listOrders(db, "org-1", query),
      refusals.InvalidMaintenance,
    );
  assert.deepEqual(transactions, []);
});

test("S6, S7.6: whether an asset has orders, and whether one is open, is asked of its orders only", async () => {
  const { db, hasWorkOrders, hasOpenWorkOrder, modules } = service({
    orders: [
      stored("o1", { assetId: ASSET }),
      stored("o2", {
        assetId: OTHER,
        status: "ANULADA",
        closedAt: new Date(0),
        closedByAccountId: "a",
      }),
      stored("o3", { assetId: FOREIGN }, "org-2"),
    ],
  });
  const { inOrganization } = modules["../../../common/organization-scope"];
  await inOrganization(db, "org-1", async (tx) => {
    assert.equal(await hasWorkOrders(tx, ASSET), true);
    assert.equal(await hasWorkOrders(tx, OTHER), true);
    assert.equal(await hasWorkOrders(tx, RETIRED), false);
    assert.equal(await hasOpenWorkOrder(tx, ASSET), true);
    // A closed order is history that stays, but it is not open.
    assert.equal(await hasOpenWorkOrder(tx, OTHER), false);
    assert.equal(await hasOpenWorkOrder(tx, RETIRED), false);
  });
});

test("S7.6: whether an asset has inspections is asked of its inspections only, and they are history that stays", async () => {
  const { db, hasInspections, hasWorkOrders, modules } = service({
    inspections: [
      { id: "i1", organizationId: "org-1", assetId: ASSET },
      { id: "i2", organizationId: "org-2", assetId: OTHER },
    ],
  });
  const { inOrganization } = modules["../../../common/organization-scope"];
  await inOrganization(db, "org-1", async (tx) => {
    assert.equal(await hasInspections(tx, ASSET), true);
    // Another organization's inspection is not seen, and one that opened no
    // order leaves the asset without orders.
    assert.equal(await hasInspections(tx, OTHER), false);
    assert.equal(await hasInspections(tx, RETIRED), false);
    assert.equal(await hasWorkOrders(tx, ASSET), false);
  });
});

test("S7.7: an asset created in maintenance opens a corrective order with a fixed reason, in the same change", async () => {
  const { db, openOrderForNewAsset, tables, tx } = service();
  let entry;
  await db.$transaction(async () => {
    entry = await openOrderForNewAsset(tx, actor, ASSET);
  });
  assert.deepEqual(plain(tables.workOrder), [
    {
      id: "new-1",
      organizationId: "org-1",
      assetId: ASSET,
      kind: "CORRECTIVA",
      reason: "Activo registrado en mantención",
      openedByAccountId: "account-1",
      planId: null,
      status: "ABIERTA",
      doneOn: null,
      openedAt: "2026-12-05T12:00:00.000Z",
      closedAt: null,
      closedByAccountId: null,
    },
  ]);
  // The caller records it with the others of its change; the state of the
  // asset is the one it was created in.
  assert.deepEqual(plain(entry), {
    organizationId: "org-1",
    actorAccountId: "account-1",
    action: "work_order.opened",
    entityId: "new-1",
    after: {
      assetId: ASSET,
      kind: "CORRECTIVA",
      planId: null,
      assetState: "EN_MANTENCION",
    },
  });
});
