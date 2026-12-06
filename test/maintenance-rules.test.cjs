const test = require("node:test");
const assert = require("node:assert/strict");
const { Buffer } = require("node:buffer");
const { load, plain } = require("../scripts/fixtures/inventory-load.cjs");

const { canonicalOrganizationId } = load("common/organization-scope.ts", {
  "../generated/prisma/client": { Prisma: {} },
});
const displayName = load("common/display-name.ts");
const dates = load("modules/mantenciones/dominio/dates.ts");
const plans = load("modules/mantenciones/dominio/plan.ts", {
  "../../../common/display-name": displayName,
  "./dates": dates,
});
const orders = load("modules/mantenciones/dominio/order.ts", {
  "node:buffer": require("node:buffer"),
  "./dates": dates,
});

const reading = { id: canonicalOrganizationId };
const CATEGORY = "6f1c2c1e-3f0a-4c55-9a3e-0c9a4a1d2b7e";
const ASSET = "0b6ac1c5-34d2-4a2c-8f1e-3a1d5b5c9e11";
const PLAN = "3a1d5b5c-9e11-4a2c-8f1e-0b6ac1c534d2";

test("S1, S7.1: a plan has a name, covers a category or an asset, repeats in months or days, and has a first date", () => {
  assert.deepEqual(
    plain(
      plans.readNewPlan(
        {
          name: "  Cambio   de aceite ",
          categoryId: CATEGORY.toUpperCase(),
          intervalMonths: 6,
          firstDate: "2027-01-31",
          // Not asked for, so it is ignored.
          active: false,
          organizationId: "other",
        },
        reading,
      ),
    ),
    {
      name: "Cambio de aceite",
      categoryId: CATEGORY,
      assetId: null,
      intervalMonths: 6,
      intervalDays: null,
      firstDate: "2027-01-31",
    },
  );
  assert.deepEqual(
    plain(
      plans.readNewPlan(
        {
          name: "Prueba hidrostática",
          assetId: ASSET,
          categoryId: null,
          intervalDays: 1825,
          intervalMonths: null,
          firstDate: "2026-12-05",
        },
        reading,
      ),
    ),
    {
      name: "Prueba hidrostática",
      categoryId: null,
      assetId: ASSET,
      intervalMonths: null,
      intervalDays: 1825,
      firstDate: "2026-12-05",
    },
  );
});

test("S1: what a plan cannot be made of is refused", () => {
  const good = {
    name: "Plan",
    categoryId: CATEGORY,
    intervalMonths: 6,
    firstDate: "2027-01-31",
  };
  assert.notEqual(plans.readNewPlan(good, reading), null);
  for (const bad of [
    // A category or an asset, exactly one.
    { categoryId: undefined },
    { categoryId: null },
    { assetId: ASSET },
    { categoryId: "not-an-id" },
    { categoryId: 1 },
    // Months or days, exactly one, whole and within a hundred years.
    { intervalMonths: undefined },
    { intervalMonths: null },
    { intervalDays: 30 },
    { intervalMonths: 0 },
    { intervalMonths: -1 },
    { intervalMonths: 1.5 },
    { intervalMonths: "6" },
    { intervalMonths: 1201 },
    { intervalMonths: undefined, intervalDays: 0 },
    { intervalMonths: undefined, intervalDays: 36501 },
    { intervalMonths: undefined, intervalDays: 2.5 },
    // The name and the first date.
    { name: undefined },
    { name: "" },
    { name: "   " },
    { name: "x".repeat(101) },
    { name: "two\nlines" },
    { name: 5 },
    { firstDate: undefined },
    { firstDate: "2027-02-30" },
    { firstDate: "27-01-31" },
    { firstDate: "0999-12-31" },
    { firstDate: "2027-01-31T00:00:00Z" },
    { firstDate: 20270131 },
  ])
    assert.equal(
      plans.readNewPlan({ ...good, ...bad }, reading),
      null,
      JSON.stringify(bad),
    );
  assert.notEqual(
    plans.readNewPlan({ ...good, intervalMonths: 1200 }, reading),
    null,
  );
  assert.notEqual(
    plans.readNewPlan(
      { ...good, intervalMonths: undefined, intervalDays: 36500 },
      reading,
    ),
    null,
  );
});

test("S1: a plan changes in its name, interval, first date and whether it is active, and in nothing it covers", () => {
  assert.deepEqual(
    plain(
      plans.readPlanChanges({
        name: " Otro ",
        firstDate: "2027-02-28",
        active: false,
      }),
    ),
    { name: "Otro", firstDate: "2027-02-28", active: false },
  );
  // The interval sent is the interval it has: the other is emptied.
  assert.deepEqual(plain(plans.readPlanChanges({ intervalMonths: 3 })), {
    intervalMonths: 3,
    intervalDays: null,
  });
  assert.deepEqual(plain(plans.readPlanChanges({ intervalDays: 45 })), {
    intervalMonths: null,
    intervalDays: 45,
  });
  assert.deepEqual(
    plain(plans.readPlanChanges({ intervalMonths: null, intervalDays: 45 })),
    { intervalMonths: null, intervalDays: 45 },
  );
  assert.deepEqual(plain(plans.readPlanChanges({ active: true, x: 1 })), {
    active: true,
  });
  for (const bad of [
    {},
    { x: 1 },
    { categoryId: CATEGORY },
    { assetId: ASSET },
    { categoryId: null },
    { intervalMonths: null },
    { intervalDays: null },
    { intervalMonths: 3, intervalDays: 45 },
    { intervalMonths: 0 },
    { intervalDays: 36501 },
    { name: "" },
    { name: null },
    { firstDate: "2027-02-30" },
    { firstDate: null },
    { active: "no" },
    { active: null },
  ])
    assert.equal(plans.readPlanChanges(bad), null, JSON.stringify(bad));
});

test("S2, S7.2: an order is preventive, for a plan, or corrective, with a reason, and may be recorded as done", () => {
  assert.deepEqual(
    plain(
      orders.readOrder(
        { kind: "preventive", assetId: ASSET, planId: PLAN, reason: "x" },
        reading,
      ),
    ),
    { kind: "preventive", assetId: ASSET, planId: PLAN, doneOn: null },
  );
  assert.deepEqual(
    plain(
      orders.readOrder(
        {
          kind: "corrective",
          assetId: ASSET.toUpperCase(),
          reason: "  Pierde aceite\npor la tapa ",
          planId: PLAN,
        },
        reading,
      ),
    ),
    {
      kind: "corrective",
      assetId: ASSET,
      reason: "Pierde aceite\npor la tapa",
      doneOn: null,
    },
  );
  assert.equal(
    orders.readOrder(
      {
        kind: "preventive",
        assetId: ASSET,
        planId: PLAN,
        doneOn: "2026-11-30",
      },
      reading,
    ).doneOn,
    "2026-11-30",
  );
  assert.equal(
    orders.readOrder(
      {
        kind: "corrective",
        assetId: ASSET,
        reason: "x",
        doneOn: null,
      },
      reading,
    ).doneOn,
    null,
  );
});

test("S2: what an order cannot be made of is refused", () => {
  const preventive = { kind: "preventive", assetId: ASSET, planId: PLAN };
  const corrective = { kind: "corrective", assetId: ASSET, reason: "Falla" };
  assert.notEqual(orders.readOrder(preventive, reading), null);
  assert.notEqual(orders.readOrder(corrective, reading), null);
  for (const bad of [
    { kind: undefined },
    { kind: "other" },
    { kind: "PREVENTIVA" },
    { kind: 1 },
    { assetId: undefined },
    { assetId: null },
    { assetId: "not-an-id" },
    { doneOn: "2026-02-30" },
    { doneOn: "30/11/2026" },
    { doneOn: 5 },
  ]) {
    assert.equal(
      orders.readOrder({ ...preventive, ...bad }, reading),
      null,
      JSON.stringify(bad),
    );
    assert.equal(
      orders.readOrder({ ...corrective, ...bad }, reading),
      null,
      JSON.stringify(bad),
    );
  }
  for (const bad of [{ planId: undefined }, { planId: null }, { planId: "x" }])
    assert.equal(
      orders.readOrder({ ...preventive, ...bad }, reading),
      null,
      JSON.stringify(bad),
    );
  for (const reason of [
    undefined,
    null,
    "",
    "   ",
    "x".repeat(501),
    "bell\u0007",
    5,
  ])
    assert.equal(
      orders.readOrder({ ...corrective, reason }, reading),
      null,
      String(reason),
    );
  assert.notEqual(
    orders.readOrder({ ...corrective, reason: "ñ".repeat(500) }, reading),
    null,
  );
});

test("S7.2: an order is carried out on the day sent, or today when none is", () => {
  assert.deepEqual(plain(orders.readCompletion({})), { doneOn: null });
  assert.deepEqual(plain(orders.readCompletion({ doneOn: null })), {
    doneOn: null,
  });
  assert.deepEqual(
    plain(orders.readCompletion({ doneOn: "2026-11-30", x: 1 })),
    {
      doneOn: "2026-11-30",
    },
  );
  for (const doneOn of ["2026-02-30", "30/11/2026", 5, "", "2026-11-30 "])
    assert.equal(orders.readCompletion({ doneOn }), null, String(doneOn));
});

test("S7.2: the names of kinds and states are those the API answers, and the database keeps", () => {
  assert.deepEqual(plain(orders.STORED_KINDS), {
    preventive: "PREVENTIVA",
    corrective: "CORRECTIVA",
  });
  assert.deepEqual(plain(orders.KIND_NAMES), {
    PREVENTIVA: "preventive",
    CORRECTIVA: "corrective",
  });
  assert.deepEqual(plain(orders.STATUS_NAMES), {
    ABIERTA: "open",
    REALIZADA: "done",
    ANULADA: "cancelled",
  });
  assert.deepEqual(plain(orders.STORED_STATUSES), {
    open: "ABIERTA",
    done: "REALIZADA",
    cancelled: "ANULADA",
  });
});

test("S2: a list of orders is asked for by state, asset or plan, and goes on from a cursor", () => {
  assert.deepEqual(plain(orders.readOrderQuery({}, reading)), {});
  const cursor = orders.encodeCursor(
    new Date("2026-12-05T10:00:00.123Z"),
    PLAN,
  );
  assert.deepEqual(
    plain(
      orders.readOrderQuery(
        {
          status: "open",
          assetId: ASSET.toUpperCase(),
          planId: PLAN,
          cursor,
          x: 1,
        },
        reading,
      ),
    ),
    {
      status: "ABIERTA",
      assetId: ASSET,
      planId: PLAN,
      cursor: { openedAt: "2026-12-05T10:00:00.123Z", id: PLAN },
    },
  );
  for (const bad of [
    { status: "ABIERTA" },
    { status: "other" },
    { status: ["open"] },
    { assetId: "x" },
    { planId: "x" },
    { assetId: ["a"] },
    { cursor: "x" },
    { cursor: `${cursor}=` },
    { cursor: Buffer.from('["x","y"]').toString("base64url") },
    { cursor: Buffer.from("[1,2]").toString("base64url") },
    { cursor: Buffer.from("{}").toString("base64url") },
    { cursor: 5 },
  ])
    assert.equal(
      orders.readOrderQuery(bad, reading),
      null,
      JSON.stringify(bad),
    );
  assert.equal(
    orders.decodeCursor(
      orders.encodeCursor(new Date("0999-12-31T00:00:00.000Z"), PLAN),
    ),
    null,
    "a moment before the year 1000 is none of ours",
  );
});

test("S7.7: the reasons the system gives an order are fixed", () => {
  assert.equal(orders.REASONS.NEW_ASSET, "Activo registrado en mantención");
  assert.equal(
    orders.REASONS.BEFORE_ORDERS,
    "Activo en mantención antes de las órdenes de trabajo",
  );
  assert.notEqual(orders.reasonText(orders.REASONS.NEW_ASSET), null);
});
