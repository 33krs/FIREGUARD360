const test = require("node:test");
const assert = require("node:assert/strict");
const { load, plain } = require("../scripts/fixtures/inventory-load.cjs");

const dates = load("modules/mantenciones/dominio/dates.ts");
const { covers, dueItems, nextDue } = load(
  "modules/mantenciones/dominio/due.ts",
  { "./dates": dates },
);

const CATEGORY = "11111111-1111-4111-8111-111111111111";
const OTHER = "11111111-1111-4111-8111-111111111112";
const plan = (id, fields = {}) => ({
  id,
  name: `Plan ${id}`,
  categoryId: CATEGORY,
  assetId: null,
  intervalMonths: 6,
  intervalDays: null,
  firstDate: "2026-03-31",
  ...fields,
});
const asset = (id, fields = {}) => ({
  id,
  code: id.toUpperCase(),
  name: `Asset ${id}`,
  categoryId: CATEGORY,
  ...fields,
});

test("S7.1: a plan covers the assets of its category, or the one asset it names", () => {
  assert.equal(covers(plan("p"), asset("a")), true);
  assert.equal(covers(plan("p"), asset("a", { categoryId: OTHER })), false);
  const single = plan("p", { categoryId: null, assetId: "a" });
  assert.equal(covers(single, asset("a", { categoryId: OTHER })), true);
  assert.equal(covers(single, asset("b")), false);
});

test("S7.1: the next day is the first date until a maintenance was done, then the last one plus the interval", () => {
  const months = plan("p", { firstDate: "2026-03-31" });
  assert.equal(nextDue(months, null), "2026-03-31");
  assert.equal(nextDue(months, "2026-08-31"), "2027-02-28");
  assert.equal(nextDue(months, "2026-01-31"), "2026-07-31");
  const days = plan("p", { intervalMonths: null, intervalDays: 90 });
  assert.equal(nextDue(days, null), "2026-03-31");
  assert.equal(nextDue(days, "2026-12-31"), "2027-03-31");
  // Five years, as a hydrostatic test of a cylinder.
  const years = plan("p", { intervalMonths: 60 });
  assert.equal(nextDue(years, "2024-02-29"), "2029-02-28");
});

test("S7.3: every covered asset has a day, the plan's first one if nothing was done, and the late ones say so", () => {
  const items = dueItems(
    [plan("p")],
    [asset("a1"), asset("a2"), asset("a3", { categoryId: OTHER })],
    [{ planId: "p", assetId: "a2", doneOn: "2026-06-30" }],
    "2026-12-05",
  );
  assert.deepEqual(plain(items), [
    {
      planId: "p",
      planName: "Plan p",
      assetId: "a1",
      assetCode: "A1",
      assetName: "Asset a1",
      dueOn: "2026-03-31",
      lastDoneOn: null,
      overdue: true,
    },
    {
      planId: "p",
      planName: "Plan p",
      assetId: "a2",
      assetCode: "A2",
      assetName: "Asset a2",
      dueOn: "2026-12-30",
      lastDoneOn: "2026-06-30",
      overdue: false,
    },
  ]);
});

test("S7.1: the day an asset is due is the last one done, whatever the order they were recorded in", () => {
  const items = dueItems(
    [plan("p", { intervalMonths: 1 })],
    [asset("a")],
    [
      { planId: "p", assetId: "a", doneOn: "2026-02-10" },
      { planId: "p", assetId: "a", doneOn: "2026-05-31" },
      { planId: "p", assetId: "a", doneOn: "2026-04-01" },
      // Another plan's, and another asset's, do not move this one.
      { planId: "q", assetId: "a", doneOn: "2026-11-30" },
      { planId: "p", assetId: "b", doneOn: "2026-11-30" },
    ],
    "2026-12-05",
  );
  assert.equal(items.length, 1);
  assert.equal(items[0].lastDoneOn, "2026-05-31");
  assert.equal(items[0].dueOn, "2026-06-30");
  assert.equal(items[0].overdue, true);
});

test("S7.3: today is not late, and the list goes from the earliest day to the latest", () => {
  const items = dueItems(
    [
      plan("late", { firstDate: "2026-12-04" }),
      plan("today", { firstDate: "2026-12-05" }),
      plan("soon", { firstDate: "2026-12-06" }),
      plan("far", { firstDate: "2030-01-01" }),
    ],
    [asset("b"), asset("a")],
    [],
    "2026-12-05",
  );
  assert.deepEqual(
    plain(
      items.map(({ planId, assetCode, overdue }) => [
        planId,
        assetCode,
        overdue,
      ]),
    ),
    [
      ["late", "A", true],
      ["late", "B", true],
      ["today", "A", false],
      ["today", "B", false],
      ["soon", "A", false],
      ["soon", "B", false],
      ["far", "A", false],
      ["far", "B", false],
    ],
  );
});

test("S7.1: an asset covered by two plans is on the list once for each", () => {
  const items = dueItems(
    [
      plan("category", { firstDate: "2026-12-01" }),
      plan("single", {
        categoryId: null,
        assetId: "a",
        firstDate: "2026-12-01",
        name: "Aceite",
      }),
    ],
    [asset("a")],
    [],
    "2026-12-05",
  );
  assert.deepEqual(plain(items.map(({ planId }) => planId).sort()), [
    "category",
    "single",
  ]);
});

test("S7.3: nothing is covered, nothing is listed", () => {
  const none = (plans, assets) =>
    plain(dueItems(plans, assets, [], "2026-12-05"));
  assert.deepEqual(none([], [asset("a")]), []);
  assert.deepEqual(none([plan("p")], []), []);
  assert.deepEqual(none([plan("p")], [asset("a", { categoryId: OTHER })]), []);
});
