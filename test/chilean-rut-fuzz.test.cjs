const test = require("node:test");
const assert = require("node:assert/strict");
const { load } = require("../scripts/fixtures/inventory-load.cjs");

const sharedModule = "../packages/shared/src/index.ts";

test("the API's RUT rule agrees with the shared one on random text", async () => {
  const { canonicalRut } = load("common/chilean-rut.ts");
  const { isValidChileanRut, formatChileanRut } = await import(sharedModule);
  // A fixed generator, so a failure repeats.
  let seed = 20261202;
  const random = () =>
    (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  const pick = (alphabet) => alphabet[Math.floor(random() * alphabet.length)];
  const written = [];
  for (let index = 0; index < 60000; index += 1) {
    let text = "";
    for (let length = Math.floor(random() * 14); length > 0; length -= 1)
      text += pick("0123456789.-kK \t\n ​");
    written.push(text);
  }
  for (let index = 0; index < 60000; index += 1) {
    let body = "";
    for (let length = 1 + Math.floor(random() * 9); length > 0; length -= 1)
      body += pick("0123456789");
    const shape = [
      body,
      body.replace(/\B(?=(\d{3})+(?!\d))/g, "."),
      body.replace(/\B(?=(\d{2})+(?!\d))/g, "."),
    ][Math.floor(random() * 3)];
    written.push(
      `${pick(["", " ", "\t"])}${shape}-${pick("0123456789kK")}${pick(["", " ", "\n"])}`,
    );
  }
  let accepted = 0;
  for (const text of written) {
    const kept = canonicalRut(text);
    assert.equal(kept !== null, isValidChileanRut(text), JSON.stringify(text));
    if (kept === null) continue;
    accepted += 1;
    assert.equal(
      kept,
      formatChileanRut(text).replaceAll(".", ""),
      JSON.stringify(text),
    );
  }
  assert.ok(accepted > 1000, `${accepted} accepted`);
});
