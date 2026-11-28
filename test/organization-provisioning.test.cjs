const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const ts = require("typescript");

function load() {
  const source = fs.readFileSync(
    "apps/api/src/organization-provisioning.ts",
    "utf8",
  );
  const code = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS },
  }).outputText;
  const exports = {};
  vm.runInNewContext(code, { exports, require: () => ({}) });
  return exports;
}

test("an organization name is one trimmed line of 1 to 100 characters", () => {
  const { organizationName, ProvisioningRejected } = load();
  assert.equal(organizationName("  Brigada Norte  "), "Brigada Norte");
  // Characters are counted, not the code units some of them take.
  for (const name of ["a", "a".repeat(100), "\u{1F692}".repeat(100)])
    assert.equal(organizationName(name), name);
  for (const name of [
    "",
    "   ",
    "a".repeat(101),
    "two\nlines",
    "carriage\rreturn",
    "a\ttab",
    "line separator",
    "paragraph separator",
    "nul\u0000character",
    "c1\u0085control",
  ])
    assert.throws(
      () => organizationName(name),
      (error) =>
        error instanceof ProvisioningRejected &&
        error.message === "Invalid organization name.",
      JSON.stringify(name),
    );
});
