const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const ts = require("typescript");

function load(systemClock = () => new Date()) {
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
    "../../../common/clock": { systemClock },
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

test("session validation reads the injected clock after the row lock", async () => {
  const systemTime = new Date("2026-01-17T12:00:00.000Z");
  const { authenticateSession } = load(() => systemTime);
  const started = new Date("2026-01-15T12:00:00.000Z");
  const events = [];
  const row = {
    id: "session",
    accountId: "account",
    createdAt: started,
    lastActiveAt: started,
  };
  const tx = {
    $queryRaw: async () => {
      events.push("lock");
      return [row];
    },
    session: { update: async ({ data }) => events.push(data.lastActiveAt) },
  };
  const db = { $transaction: async (work) => work(tx) };
  const clockAt = (at) => () => {
    events.push("clock");
    return at;
  };
  const soon = new Date("2026-01-16T12:00:00.000Z");
  assert.equal(
    await authenticateSession(db, "secret", clockAt(soon)),
    "account",
  );
  assert.deepEqual(events, ["lock", "clock", soon]);
  // Idle for 30 days by that clock: refused, and nothing is written.
  events.length = 0;
  const late = new Date("2026-02-14T12:00:00.000Z");
  assert.equal(await authenticateSession(db, "secret", clockAt(late)), null);
  assert.deepEqual(events, ["lock", "clock"]);
  // Without a clock, the system clock dates the activity.
  events.length = 0;
  assert.equal(await authenticateSession(db, "secret"), "account");
  assert.deepEqual(events, ["lock", systemTime]);
});
