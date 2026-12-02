const test = require("node:test");
const assert = require("node:assert/strict");
const { load } = require("../scripts/fixtures/inventory-load.cjs");

const sharedModule = "../packages/shared/src/index.ts";
const rut = () => load("common/chilean-rut.ts");

test("a RUT is kept without dots and with an upper case K", () => {
  const { canonicalRut } = rut();
  assert.equal(canonicalRut("12.345.678-5"), "12345678-5");
  assert.equal(canonicalRut("12345678-5"), "12345678-5");
  assert.equal(canonicalRut("  12.345.678-5 "), "12345678-5");
  assert.equal(canonicalRut("76.123.451-K"), "76123451-K");
  assert.equal(canonicalRut("76.123.451-k"), "76123451-K");
  assert.equal(canonicalRut("1-9"), "1-9");
});

test("what is not a RUT is refused, as the shared rule refuses it", () => {
  const { canonicalRut } = rut();
  for (const wrong of [
    // The verifier is wrong.
    "12.345.678-4",
    // The dots are not in groups of three.
    "123.45.678-5",
    "1.2.3-5",
    // Not digits, or not a hyphen.
    "12A345678-5",
    "123456785",
    "12345678–5",
    "12 345 678-5",
    // A leading zero, nothing, or too many digits.
    "012345678-5",
    "0-0",
    "-5",
    "123456789-5",
    "",
    "   ",
    // Not text.
    null,
    undefined,
    12345678,
    {},
    ["12345678-5"],
  ])
    assert.equal(canonicalRut(wrong), null, JSON.stringify(wrong));
});

test("the API's RUT rule is the shared one, over a wide sample", async () => {
  const { canonicalRut } = rut();
  const { isValidChileanRut, formatChileanRut } = await import(sharedModule);
  const dotted = (body) => body.replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  const bodies = new Set(["1", "9", "10", "99", "100", "999", "1000"]);
  // Every length and a spread of values in each, plus the edges of 8 digits.
  for (let value = 1; value < 100_000_000; value += 99_991)
    bodies.add(String(value));
  for (const edge of ["10000000", "99999999", "12345678", "76123451"])
    bodies.add(edge);
  let accepted = 0;
  for (const body of bodies)
    for (const verifier of "0123456789Kk") {
      for (const written of [
        `${body}-${verifier}`,
        `${dotted(body)}-${verifier}`,
        // Dots that are out of place.
        `${body.split("").join(".")}-${verifier}`,
        ` ${body}-${verifier} `,
      ]) {
        const valid = isValidChileanRut(written);
        const kept = canonicalRut(written);
        assert.equal(kept !== null, valid, written);
        if (valid) {
          accepted += 1;
          assert.equal(
            kept,
            formatChileanRut(written).replaceAll(".", ""),
            written,
          );
        }
      }
    }
  // The sample holds valid RUTs too, not only refusals.
  assert.ok(accepted > 1000, `${accepted} accepted`);
});
