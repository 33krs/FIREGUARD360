const test = require("node:test");
const assert = require("node:assert/strict");

const sharedModule = "../packages/shared/src/index.ts";

test("U-01 validates Chilean RUT values with and without dots, including K", async () => {
  const { isValidChileanRut } = await import(sharedModule);

  assert.equal(isValidChileanRut("12.345.678-5"), true);
  assert.equal(isValidChileanRut("12345678-5"), true);
  assert.equal(isValidChileanRut("76.123.451-K"), true);
  assert.equal(isValidChileanRut("76.123.451-k"), true);
  assert.equal(isValidChileanRut("12.345.678-4"), false);
  assert.equal(isValidChileanRut("123.45.678-5"), false);
  assert.equal(isValidChileanRut("12A345678-5"), false);
  assert.equal(isValidChileanRut("123456785"), false);
  assert.equal(isValidChileanRut(null), false);
});

test("U-01 formats valid RUT values canonically and rejects invalid values", async () => {
  const { formatChileanRut } = await import(sharedModule);

  assert.equal(formatChileanRut("12345678-5"), "12.345.678-5");
  assert.equal(formatChileanRut("76.123.451-k"), "76.123.451-K");
  assert.throws(() => formatChileanRut("12.345.678-4"), RangeError);
});

test("U-02 formats CLP without decimals, including zero and negative amounts", async () => {
  const { formatClp } = await import(sharedModule);

  assert.equal(formatClp(19_990), "$19.990");
  assert.equal(formatClp(0), "$0");
  assert.equal(formatClp(-19_990), "-$19.990");
  assert.throws(() => formatClp(19_990.5), RangeError);
  assert.throws(() => formatClp(Number.MAX_SAFE_INTEGER + 1), RangeError);
});

test("U-03 calculates straight-line book value with a residual-value floor", async () => {
  const { calculateStraightLineBookValue } = await import(sharedModule);
  const asset = {
    acquisitionCostClp: 1_000_000,
    residualValueClp: 100_000,
    usefulLifeMonths: 60,
  };

  assert.equal(
    calculateStraightLineBookValue({ ...asset, elapsedMonths: 0 }),
    1_000_000,
  );
  assert.equal(
    calculateStraightLineBookValue({ ...asset, elapsedMonths: 30 }),
    500_000,
  );
  assert.equal(
    calculateStraightLineBookValue({ ...asset, elapsedMonths: 60 }),
    100_000,
  );
  assert.equal(
    calculateStraightLineBookValue({ ...asset, elapsedMonths: 90 }),
    100_000,
  );
  const fractionalValue = calculateStraightLineBookValue({
    acquisitionCostClp: 1_000,
    residualValueClp: 100,
    elapsedMonths: 1,
    usefulLifeMonths: 3,
  });
  assert.ok(Math.abs(fractionalValue - 2_000 / 3) < 1e-9);
  assert.equal(Number.isInteger(fractionalValue), false);
});

test("U-03 rejects invalid cost, residual value, and useful-life inputs", async () => {
  const { calculateStraightLineBookValue } = await import(sharedModule);
  const valid = {
    acquisitionCostClp: 1_000_000,
    residualValueClp: 100_000,
    elapsedMonths: 30,
    usefulLifeMonths: 60,
  };

  assert.throws(
    () => calculateStraightLineBookValue({ ...valid, residualValueClp: -1 }),
    RangeError,
  );
  assert.throws(
    () =>
      calculateStraightLineBookValue({ ...valid, residualValueClp: 1_000_001 }),
    RangeError,
  );
  assert.throws(
    () => calculateStraightLineBookValue({ ...valid, elapsedMonths: -1 }),
    RangeError,
  );
  assert.throws(
    () => calculateStraightLineBookValue({ ...valid, usefulLifeMonths: 0 }),
    RangeError,
  );
});
