// The value of an asset today (U-03, S2, S6.1, S7): the months that count, the
// data it needs, and the total of an inventory.
const test = require("node:test");
const assert = require("node:assert/strict");
const { load, plain } = require("../scripts/fixtures/inventory-load.cjs");

const { elapsedMonths, currentValue, totalOf } = load(
  "modules/reportes/dominio/valuation.ts",
);

const ASSET = {
  cost: 1_200_000,
  residualValue: 100_000,
  usefulLifeMonths: 12,
  acquisitionDate: "2026-01-15",
};
const worth = (today, fields = {}) =>
  currentValue({ ...ASSET, ...fields }, today);

test("a month counts once its day is reached", () => {
  assert.equal(elapsedMonths("2026-01-15", "2026-02-14"), 0);
  assert.equal(elapsedMonths("2026-01-15", "2026-02-15"), 1);
  assert.equal(elapsedMonths("2026-01-31", "2026-02-27"), 0);
  assert.equal(elapsedMonths("2026-01-31", "2026-02-28"), 1);
  assert.equal(elapsedMonths("2024-12-24", "2026-12-24"), 24);
  assert.equal(elapsedMonths("2027-01-01", "2026-12-24"), 0);
});

test("U-03 an asset loses value by the month, down to its residual value", () => {
  assert.equal(worth("2026-01-15"), 1_200_000);
  assert.equal(worth("2026-07-15"), 600_000);
  assert.equal(worth("2026-12-15"), 100_000);
  assert.equal(worth("2040-01-01"), 100_000);
  assert.equal(worth("2025-01-01"), 1_200_000);
  assert.equal(worth("2026-02-15", { cost: 1_000, residualValue: 0 }), 917);
});

test("without cost, acquisition date or useful life there is no value", () => {
  for (const field of ["cost", "acquisitionDate", "usefulLifeMonths"])
    assert.equal(worth("2026-07-15", { [field]: null }), null);
  assert.equal(worth("2026-07-15", { cost: 0, residualValue: 0 }), 0);
});

test("the total says how many assets it adds and how many have no data", () => {
  assert.deepEqual(plain(totalOf([], "2026-07-15")), {
    total: 0,
    valued: 0,
    withoutData: 0,
  });
  assert.deepEqual(
    plain(totalOf([ASSET, ASSET, { ...ASSET, cost: null }], "2026-07-15")),
    { total: 1_200_000, valued: 2, withoutData: 1 },
  );
});

// The API cannot import the ES module package, as with the RUT.
test("the value is the one of the shared rule, in whole pesos", async () => {
  const { calculateStraightLineBookValue } =
    await import("../packages/shared/src/index.ts");
  for (const cost of [1, 999, 1_850_000, 999_999_999_999])
    for (const usefulLifeMonths of [1, 7, 60, 180])
      for (const today of ["2026-01-15", "2026-08-20", "2033-03-01"])
        assert.equal(
          worth(today, { cost, usefulLifeMonths, residualValue: 1 }),
          Math.round(
            calculateStraightLineBookValue({
              acquisitionCostClp: cost,
              residualValueClp: 1,
              usefulLifeMonths,
              elapsedMonths: elapsedMonths(ASSET.acquisitionDate, today),
            }),
          ),
        );
});

test("half a peso always rounds up, in the shared rule too", async () => {
  const { calculateStraightLineBookValue } =
    await import("../packages/shared/src/index.ts");
  // 129.990 × 7/12 = 75.827,5 and 45.990 × 7/12 = 26.827,5.
  for (const [cost, value] of [
    [129_990, 75_828],
    [45_990, 26_828],
  ]) {
    assert.equal(worth("2026-06-15", { cost, residualValue: 0 }), value);
    assert.equal(
      calculateStraightLineBookValue({
        acquisitionCostClp: cost,
        residualValueClp: 0,
        elapsedMonths: 5,
        usefulLifeMonths: 12,
      }),
      value - 0.5,
    );
  }
});
