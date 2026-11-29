const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const ts = require("typescript");
const vm = require("node:vm");

const code = ts.transpileModule(
  fs.readFileSync(
    "apps/api/src/modules/identidad/dominio/session-lifetime.ts",
    "utf8",
  ),
  { compilerOptions: { module: ts.ModuleKind.CommonJS } },
).outputText;
const exportsObject = {};
vm.runInNewContext(code, { exports: exportsObject, Date, Number });
const { sessionIsValid } = exportsObject;
const day = 86400000;
const created = new Date("2030-01-01T00:00:00Z");

test("session expires at 30 days of inactivity or 90 days from creation", () => {
  assert.equal(
    sessionIsValid(created, created, new Date(+created + 30 * day - 1)),
    true,
  );
  assert.equal(
    sessionIsValid(created, created, new Date(+created + 30 * day)),
    false,
  );
  const recent = new Date(+created + 89 * day);
  assert.equal(
    sessionIsValid(created, recent, new Date(+created + 90 * day - 1)),
    true,
  );
  assert.equal(
    sessionIsValid(created, recent, new Date(+created + 90 * day)),
    false,
  );
  assert.equal(sessionIsValid(created, new Date(+created - 1), created), false);
  assert.equal(sessionIsValid(created, new Date(NaN), created), false);
  assert.equal(sessionIsValid(new Date(NaN), created, created), false);
  assert.equal(sessionIsValid(created, created, new Date(NaN)), false);
  assert.equal(sessionIsValid(created, new Date(+created + 1), created), false);
});
