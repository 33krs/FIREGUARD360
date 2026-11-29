const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const ts = require("typescript");

function load() {
  const source = fs.readFileSync(
    "apps/api/src/modules/identidad/aplicacion/session-service.ts",
    "utf8",
  );
  const code = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS },
  }).outputText;
  const exports = {};
  const deps = {
    "../dominio/session-token": {
      issueSessionToken: () => ({ token: "secret", tokenHash: "digest" }),
      digestSessionToken: (token) => {
        if (token !== "secret") throw Error();
        return "digest";
      },
    },
    "../dominio/session-lifetime": {
      sessionIsValid: (created, active, now) =>
        +now - +active < 30 * 86400000 && +now - +created < 90 * 86400000,
    },
  };
  vm.runInNewContext(code, { exports, require: (name) => deps[name], Date });
  return exports;
}

test("session service stores digest and validates under a row lock", async () => {
  const { createSession, authenticateSession } = load();
  const now = new Date();
  const saved = [];
  const row = {
    id: "session",
    accountId: "account",
    tokenHash: "digest",
    createdAt: now,
    lastActiveAt: now,
  };
  const tx = {
    $queryRaw: async () => [row],
    session: { update: async (v) => saved.push(v.data) },
  };
  const db = {
    session: { create: async (v) => saved.push(v.data) },
    $transaction: async (fn) => fn(tx),
  };
  assert.equal(await createSession(db, "account"), "secret");
  assert.equal(saved[0].tokenHash, "digest");
  assert.equal(JSON.stringify(saved).includes("secret"), false);
  assert.equal(await authenticateSession(db, "secret"), "account");
  assert.ok(saved[1].lastActiveAt instanceof Date);
  assert.equal(await authenticateSession(db, "invalid"), null);
  tx.$queryRaw = async () => [
    { ...row, createdAt: new Date(0), lastActiveAt: new Date(0) },
  ];
  assert.equal(await authenticateSession(db, "secret"), null);
  assert.equal(saved.length, 2);
});
