const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const ts = require("typescript");

function load(file, globals) {
  const code = ts.transpileModule(fs.readFileSync(file, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS },
  }).outputText;
  const exports = {};
  vm.runInNewContext(code, { exports, ...globals });
  return exports;
}

test("the default clock is the real time, read on every call", () => {
  const { systemClock } = load("apps/api/src/common/clock.ts", { Date });
  const before = Date.now();
  const first = systemClock();
  const after = Date.now();
  assert.ok(first.getTime() >= before && first.getTime() <= after);
  // A later call gives a later time, not one kept from the first.
  while (Date.now() === after);
  assert.ok(systemClock().getTime() > after);
});
