const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const ts = require("typescript");

function load(verify, create, record = async () => {}) {
  const source = fs.readFileSync(
    "apps/api/src/modules/identidad/aplicacion/login-service.ts",
    "utf8",
  );
  const output = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS },
  }).outputText;
  const exports = {};
  const deps = {
    "../../../common/email": { normalizeEmail: (v) => v.trim().toLowerCase() },
    "../infraestructura/password": { verifyPassword: verify },
    "./session-service": { createSession: create },
    "./access-log": { recordAccess: record },
    "../dominio/login-lockout": {
      isLocked: () => false,
      nextFailure: () => ({ failures: 1, blockedUntil: null }),
    },
    "node:crypto": require("node:crypto"),
  };
  vm.runInNewContext(output, { exports, require: (name) => deps[name] });
  return exports.login;
}

test("login returns a session only for a valid password and uses neutral failures", async () => {
  let account = { id: "account", passwordHash: "stored" };
  const calls = [];
  let issued = 0;
  const recorded = [];
  const tx = {
    $executeRaw: async () => 1,
    $queryRaw: async (query, email) => {
      const sql = query.join("?");
      if (sql.includes('"LoginAttempt"'))
        return [{ failures: 0, blockedUntil: null }];
      if (sql.includes("clock_timestamp")) return [{ now: new Date() }];
      calls.push(email);
      return account ? [account] : [];
    },
  };
  const db = { $transaction: async (fn) => fn(tx) };
  const login = load(
    async (hash, password) => {
      calls.push(hash);
      return hash === "stored" && password === "correct";
    },
    async (client, id) => {
      issued++;
      assert.equal(client, tx);
      return `token:${id}`;
    },
    // In the same transaction, and only for who entered.
    async (client, kind, accountId) => {
      assert.equal(client, tx);
      recorded.push([kind, accountId]);
    },
  );
  assert.equal(
    await login(db, "  A@EXAMPLE.TEST ", "correct"),
    "token:account",
  );
  assert.equal(calls[0], "a@example.test");
  assert.equal(await login(db, "a@example.test", "wrong"), null);
  account = null;
  assert.equal(await login(db, "a@example.test", "wrong"), null);
  assert.ok(calls.at(-1));
  account = { id: "account", passwordHash: null };
  assert.equal(await login(db, "a@example.test", "wrong"), null);
  assert.equal(issued, 1);
  assert.deepEqual(recorded, [["login", "account"]]);
});
