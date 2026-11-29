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

test("pending invitations are those the clock has not expired", async () => {
  const events = [];
  const modules = {
    "../../../common/clock": { systemClock: () => new Date() },
    "../../../common/organization-scope": {
      inOrganization: (db, _organizationId, work) => {
        events.push("transaction");
        return work(db);
      },
    },
  };
  const { listPendingInvitations } = load(
    "apps/api/src/modules/organizaciones/aplicacion/pending-invitations.ts",
    { require: (name) => modules[name] ?? {} },
  );
  const since = [];
  const db = {
    invitation: {
      findMany: async ({ where }) => {
        since.push(where.expiresAt.gt);
        return [];
      },
    },
  };
  const at = new Date("2026-01-15T12:00:00.000Z");
  await listPendingInvitations(db, "org", () => {
    events.push("clock");
    return at;
  });
  assert.deepEqual(events, ["transaction", "clock"]);
  assert.equal(since[0], at);
  // Without one it is the real time.
  const before = Date.now();
  await listPendingInvitations(db, "org");
  assert.ok(since[1].getTime() >= before && since[1].getTime() <= Date.now());
});
