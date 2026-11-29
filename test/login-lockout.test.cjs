const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const ts = require("typescript");

function load() {
  const source = fs.readFileSync(
    "apps/api/src/modules/identidad/dominio/login-lockout.ts",
    "utf8",
  );
  const output = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS },
  }).outputText;
  const exports = {};
  vm.runInNewContext(output, { exports });
  return exports;
}

test("five failures block for fifteen minutes and expiry resets the counter", () => {
  const { nextFailure, isLocked } = load();
  let state = { failures: 0, blockedUntil: null };
  for (let i = 1; i <= 5; i++) {
    state = nextFailure(state, 1000);
    assert.equal(state.failures, i);
    assert.equal(isLocked(state, 1000), i === 5);
  }
  assert.equal(state.blockedUntil, 901000);
  assert.equal(isLocked(state, 900999), true);
  assert.equal(isLocked(state, 901000), false);
  assert.equal(nextFailure(state, 901000).failures, 1);
});
