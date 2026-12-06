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
const displayName = load("common/display-name.ts");
const dates = load(`${MODULE}/dominio/dates.ts`);
const planDomain = load(`${MODULE}/dominio/plan.ts`, {
  "../../../common/display-name": displayName,
  "./dates": dates,
});
const dueDomain = load(`${MODULE}/dominio/due.ts`, { "./dates": dates });
const refusals = load(`${MODULE}/aplicacion/refusals.ts`);

class NotAMaintenanceManager extends Error {}

const CATEGORY = "11111111-1111-4111-8111-111111111111";
const OTHER_CATEGORY = "11111111-1111-4111-8111-111111111112";
const FOREIGN_CATEGORY = "11111111-1111-4111-8111-111111111113";
const ASSET = "22222222-2222-4222-8222-222222222221";
const RETIRED = "22222222-2222-4222-8222-222222222222";
const DELETED = "22222222-2222-4222-8222-222222222223";
const FOREIGN_ASSET = "22222222-2222-4222-8222-222222222224";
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
/** A plan as the database holds it. */
const stored = (id, record = {}, organizationId = "org-1") => ({
  id,
  organizationId,
  name: `Plan ${id}`,
  categoryId: CATEGORY,
  assetId: null,
  intervalMonths: 6,
  intervalDays: null,
  firstDate: new Date("2026-03-31T00:00:00.000Z"),
  active: true,
  createdAt: new Date("2026-12-01T10:00:00.000Z"),
  ...record,
});
const order = (id, record = {}) => ({
  id,
  organizationId: "org-1",
  assetId: ASSET,
  kind: "PREVENTIVA",
  planId: "p1",
  reason: null,
  status: "REALIZADA",
  doneOn: new Date("2026-06-30T00:00:00.000Z"),
  ...record,
});

function service({ plans = [], orders = [], assets = [] } = {}) {
  const fake = fakeDatabase(
    {
      maintenancePlan: plans,
      workOrder: orders,
      asset: [
        asset(ASSET),
        asset(RETIRED, { state: "DE_BAJA" }),
        asset(DELETED, { deletedAt: new Date(0) }),
        asset(FOREIGN_ASSET, {}, "org-2"),
        ...assets,
      ],
      category: [
        { id: CATEGORY, organizationId: "org-1" },
        { id: OTHER_CATEGORY, organizationId: "org-1" },
        { id: FOREIGN_CATEGORY, organizationId: "org-2" },
      ],
    },
    // What the database fills in by itself.
    { maintenancePlan: () => ({ active: true, createdAt: new Date(NOW) }) },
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
    "../../organizaciones": organizaciones,
    "./refusals": refusals,
    "./records": records,
  };
  const plansModule = load(`${MODULE}/aplicacion/plans.ts`, {
    ...shared,
    "../dominio/plan": planDomain,
  });
  const dueModule = load(`${MODULE}/aplicacion/due.ts`, {
    ...shared,
    "../../../common/clock": load("common/clock.ts"),
    "../dominio/dates": dates,
    "../dominio/due": dueDomain,
  });
  return { ...fake, ...plansModule, ...dueModule, state, log };
}

const steps = (log) => log.map(([step]) => step);
const body = (record = {}) => ({
  name: "  Cambio de aceite ",
  categoryId: CATEGORY,
  intervalMonths: 6,
  firstDate: "2027-01-31",
  ...record,
});

test("S1: a plan for a category is stored for the organization, and the audit keeps what it covers and not its name", async () => {
  const { db, createPlan, tables, audit, log, transactions } = service();
  const made = await createPlan(db, {
    ...actor,
    fields: { ...body(), organizationId: "org-2", active: false },
  });
  assert.deepEqual(plain(made), {
    id: "new-1",
    name: "Cambio de aceite",
    categoryId: CATEGORY,
    assetId: null,
    intervalMonths: 6,
    intervalDays: null,
    firstDate: "2027-01-31",
    active: true,
    createdAt: "2026-12-05T12:00:00.000Z",
  });
  assert.deepEqual(plain(tables.maintenancePlan), [
    {
      id: "new-1",
      organizationId: "org-1",
      name: "Cambio de aceite",
      categoryId: CATEGORY,
      assetId: null,
      intervalMonths: 6,
      intervalDays: null,
      firstDate: "2027-01-31T00:00:00.000Z",
      active: true,
      createdAt: "2026-12-05T12:00:00.000Z",
    },
  ]);
  assert.deepEqual(audit, [
    {
      organizationId: "org-1",
      actorAccountId: "account-1",
      action: "maintenance_plan.created",
      entityId: "new-1",
      after: {
        categoryId: CATEGORY,
        assetId: null,
        intervalMonths: 6,
        intervalDays: null,
        firstDate: "2027-01-31",
        active: true,
      },
    },
  ]);
  // Locked and checked once more before anything is read or written; read
  // committed, and waiting for its turn.
  assert.deepEqual(steps(log), [
    "lock",
    "recheck",
    "category.findFirst",
    "maintenancePlan.create",
    "audit",
  ]);
  assert.deepEqual(plain(transactions), [
    { isolationLevel: "ReadCommitted", maxWait: 60000, timeout: 60000 },
  ]);
});

test("S1: a plan for one asset, in days, is stored the same way", async () => {
  const { db, createPlan, tables, audit } = service();
  const made = await createPlan(db, {
    ...actor,
    fields: {
      name: "Prueba hidrostática",
      assetId: ASSET,
      intervalDays: 1825,
      firstDate: "2026-12-05",
    },
  });
  assert.equal(made.assetId, ASSET);
  assert.equal(made.categoryId, null);
  assert.equal(made.intervalDays, 1825);
  assert.equal(made.intervalMonths, null);
  assert.equal(tables.maintenancePlan.length, 1);
  assert.equal(audit[0].after.assetId, ASSET);
});

test("S1: a plan covers only what exists in the organization and can still be maintained", async () => {
  const { db, createPlan, tables, audit } = service();
  for (const [fields, refusal] of [
    [{ categoryId: FOREIGN_CATEGORY }, refusals.MaintenanceCategoryNotFound],
    [
      { categoryId: "99999999-9999-4999-8999-999999999999" },
      refusals.MaintenanceCategoryNotFound,
    ],
    [
      { categoryId: undefined, assetId: FOREIGN_ASSET },
      refusals.MaintenanceAssetNotFound,
    ],
    [
      { categoryId: undefined, assetId: DELETED },
      refusals.MaintenanceAssetNotFound,
    ],
  ])
    await assert.rejects(
      createPlan(db, { ...actor, fields: body(fields) }),
      refusal,
      JSON.stringify(fields),
    );
  await assert.rejects(
    createPlan(db, {
      ...actor,
      fields: body({ categoryId: undefined, assetId: RETIRED }),
    }),
    (error) =>
      error instanceof refusals.MaintenanceRefused &&
      error.reason === "asset_decommissioned" &&
      error.message === "A decommissioned asset has no maintenance",
  );
  assert.deepEqual(tables.maintenancePlan, []);
  assert.deepEqual(audit, []);
});

test("S1: a request that cannot be read opens no transaction", async () => {
  const { db, createPlan, updatePlan, transactions } = service({
    plans: [stored("p1")],
  });
  for (const fields of [
    {},
    body({ name: "" }),
    body({ intervalMonths: undefined }),
    body({ categoryId: undefined }),
    body({ firstDate: "2027-02-30" }),
  ])
    await assert.rejects(
      createPlan(db, { ...actor, fields }),
      refusals.InvalidMaintenance,
    );
  for (const fields of [{}, { categoryId: CATEGORY }, { active: "no" }])
    await assert.rejects(
      updatePlan(db, { ...actor, planId: "p1", fields }),
      refusals.InvalidMaintenance,
    );
  assert.deepEqual(transactions, []);
});

test("S8: someone who lost the permission meanwhile creates and changes nothing", async () => {
  const { db, createPlan, updatePlan, state, tables, audit, log } = service({
    plans: [stored("p1")],
  });
  state.manages = false;
  await assert.rejects(
    createPlan(db, { ...actor, fields: body() }),
    NotAMaintenanceManager,
  );
  await assert.rejects(
    updatePlan(db, { ...actor, planId: "p1", fields: { name: "Otro" } }),
    NotAMaintenanceManager,
  );
  assert.equal(tables.maintenancePlan.length, 1);
  assert.equal(tables.maintenancePlan[0].name, "Plan p1");
  assert.deepEqual(audit, []);
  assert.ok(!steps(log).includes("maintenancePlan.create"));
  assert.ok(!steps(log).includes("maintenancePlan.update"));
});

test("S1: a plan changes in the fields sent, and the audit names which", async () => {
  const { db, updatePlan, tables, audit, log } = service({
    plans: [stored("p1")],
  });
  const changed = await updatePlan(db, {
    ...actor,
    planId: "p1",
    fields: { name: " Otro nombre ", firstDate: "2026-04-30", active: false },
  });
  assert.equal(changed.name, "Otro nombre");
  assert.equal(changed.firstDate, "2026-04-30");
  assert.equal(changed.active, false);
  assert.equal(tables.maintenancePlan[0].name, "Otro nombre");
  assert.deepEqual(audit, [
    {
      organizationId: "org-1",
      actorAccountId: "account-1",
      action: "maintenance_plan.updated",
      entityId: "p1",
      before: {
        categoryId: CATEGORY,
        assetId: null,
        intervalMonths: 6,
        intervalDays: null,
        firstDate: "2026-03-31",
        active: true,
      },
      after: {
        categoryId: CATEGORY,
        assetId: null,
        intervalMonths: 6,
        intervalDays: null,
        firstDate: "2026-04-30",
        active: false,
        changed: ["name", "firstDate", "active"],
      },
    },
  ]);
  assert.deepEqual(steps(log).slice(0, 3), [
    "lock",
    "recheck",
    "maintenancePlan.findFirst",
  ]);
});

test("S1: sending the other interval makes it the plan's interval", async () => {
  const { db, updatePlan, tables, audit } = service({ plans: [stored("p1")] });
  const changed = await updatePlan(db, {
    ...actor,
    planId: "p1",
    fields: { intervalDays: 45 },
  });
  assert.equal(changed.intervalDays, 45);
  assert.equal(changed.intervalMonths, null);
  assert.equal(tables.maintenancePlan[0].intervalMonths, null);
  assert.deepEqual(audit[0].after.changed, ["intervalMonths", "intervalDays"]);
});

test("S1: what a plan already has changes nothing and leaves no audit", async () => {
  const { db, updatePlan, audit, log } = service({ plans: [stored("p1")] });
  const same = await updatePlan(db, {
    ...actor,
    planId: "p1",
    fields: { name: "Plan p1", intervalMonths: 6, firstDate: "2026-03-31" },
  });
  assert.equal(same.id, "p1");
  assert.deepEqual(audit, []);
  assert.ok(!steps(log).includes("maintenancePlan.update"));
});

test("S1: a plan of another organization, or none, is not found", async () => {
  const { db, updatePlan, readPlan } = service({
    plans: [stored("p1"), stored("p2", {}, "org-2")],
  });
  for (const planId of ["p2", "p3"]) {
    await assert.rejects(
      updatePlan(db, { ...actor, planId, fields: { active: false } }),
      refusals.PlanNotFound,
    );
    await assert.rejects(readPlan(db, "org-1", planId), refusals.PlanNotFound);
  }
  assert.equal((await readPlan(db, "org-1", "p1")).id, "p1");
});

test("S1: the plans of the organization are listed by name, and no one else's", async () => {
  const { db, listPlans, log } = service({
    plans: [
      stored("p1"),
      stored("p2", { active: false }),
      stored("p3", {}, "org-2"),
    ],
  });
  const listed = await listPlans(db, "org-1");
  assert.deepEqual(plain(listed.map(({ id, active }) => [id, active])), [
    ["p1", true],
    ["p2", false],
  ]);
  const query = log.find(([step]) => step === "maintenancePlan.findMany")[1];
  assert.deepEqual(query.orderBy, [{ name: "asc" }, { id: "asc" }]);
});

test("S5, S7.3: what is due is computed from the clock's day in America/Santiago, for the assets that can still be maintained", async () => {
  const BYPASS = "22222222-2222-4222-8222-222222222225";
  const MAINTAINED = "22222222-2222-4222-8222-222222222226";
  const { db, listDue } = service({
    assets: [
      asset(BYPASS, { categoryId: OTHER_CATEGORY }),
      asset(MAINTAINED, { state: "EN_MANTENCION" }),
    ],
    plans: [
      stored("p1", { firstDate: new Date("2026-12-04T00:00:00.000Z") }),
      stored("p2", {
        categoryId: null,
        assetId: BYPASS,
        intervalMonths: null,
        intervalDays: 30,
        firstDate: new Date("2026-12-31T00:00:00.000Z"),
      }),
      // Archived, or of another organization: not listed.
      stored("p3", { active: false }),
      stored("p4", {}, "org-2"),
    ],
    orders: [
      order("o1", { assetId: ASSET, planId: "p1" }),
      // Not carried out, not preventive, of another plan, of another
      // organization: none of them moves the day.
      order("o2", { planId: "p1", status: "ABIERTA", doneOn: null }),
      order("o3", { planId: "p1", status: "ANULADA", doneOn: null }),
      order("o4", { planId: null, kind: "CORRECTIVA", reason: "x" }),
      order("o5", { planId: "p3" }),
      { ...order("o6", { planId: "p1" }), organizationId: "org-2" },
    ],
  });
  const listed = async (instant) =>
    plain(
      (await listDue(db, "org-1", () => new Date(instant))).map(
        ({ planId, assetCode, dueOn, lastDoneOn, overdue }) => [
          planId,
          assetCode,
          dueOn,
          lastDoneOn,
          overdue,
        ],
      ),
    );
  // 02:00 UTC on 5 December is still the 4th in Santiago (UTC-3), and a day
  // that is today is not late. The retired and the deleted assets are left out;
  // the one in maintenance is not.
  assert.deepEqual(await listed("2026-12-05T02:00:00Z"), [
    ["p1", "C-6", "2026-12-04", null, false],
    // Done on 30/06 with 6 months: 30/12.
    ["p1", "C-1", "2026-12-30", "2026-06-30", false],
    ["p2", "C-5", "2026-12-31", null, false],
  ]);
  // One hour later it is the 5th there, and the first is late.
  assert.deepEqual(await listed("2026-12-05T03:00:00Z"), [
    ["p1", "C-6", "2026-12-04", null, true],
    ["p1", "C-1", "2026-12-30", "2026-06-30", false],
    ["p2", "C-5", "2026-12-31", null, false],
  ]);
});

test("S7.3: with no active plan nothing is asked of the assets", async () => {
  const { db, listDue, log } = service({
    plans: [stored("p1", { active: false })],
  });
  assert.deepEqual(plain(await listDue(db, "org-1", clock)), []);
  assert.ok(!steps(log).includes("asset.findMany"));
});
