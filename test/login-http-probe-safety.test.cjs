const test = require("node:test");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");

test("PostgreSQL login probe rejects ambient database credentials", () => {
  const env = {
    ...process.env,
    DATABASE_URL: "postgresql://example.invalid/production",
  };
  delete env.FIREGUARD_TEST_DATABASE_URL;
  delete env.FIREGUARD_TEST_ISOLATED;
  const result = spawnSync(
    process.execPath,
    ["scripts/fixtures/login-http-postgres-probe.cjs"],
    { encoding: "utf8", env },
  );
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /isolated test database/i);
});

test("PostgreSQL login probe requires the isolation flag and both URLs", () => {
  const url = "postgresql://example.invalid/test";
  for (const variables of [
    { FIREGUARD_TEST_ISOLATED: "1", APP_DATABASE_URL: url },
    { FIREGUARD_TEST_DATABASE_URL: url, APP_DATABASE_URL: url },
    { FIREGUARD_TEST_ISOLATED: "1", FIREGUARD_TEST_DATABASE_URL: url },
  ]) {
    const env = { ...process.env };
    delete env.APP_DATABASE_URL;
    delete env.FIREGUARD_TEST_ISOLATED;
    delete env.FIREGUARD_TEST_DATABASE_URL;
    Object.assign(env, variables);
    const result = spawnSync(
      process.execPath,
      ["scripts/fixtures/login-http-postgres-probe.cjs"],
      { encoding: "utf8", env },
    );
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /isolated test database/i);
  }
});

test("cleanup failures set a nonzero exit even in warn-only rejection mode", () => {
  const os = require("node:os");
  const path = require("node:path");
  const fs = require("node:fs");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "login-probe-test-"));
  try {
    const preload = path.join(dir, "preload.cjs");
    fs.writeFileSync(
      preload,
      `
      const Module = require("node:module");
      const original = Module._load;
      let requests = 0;
      let counts = 0;
      const db = {
        account: { create: async () => { if (process.env.FAIL_SETUP === "1") throw new Error("setup failure"); return { id: "account" }; }, deleteMany: async () => {} },
        loginAttempt: { deleteMany: async () => { throw new Error("cleanup failure"); }, findUniqueOrThrow: async () => ({ failures: 0, blockedUntil: null }) },
        session: { count: async () => counts++ === 0 ? 0 : 1 },
        $executeRaw: async () => 1,
        $queryRaw: async () => [{ started: "2026-01-01 00:00:00+00", connections: 1 }],
        $disconnect: async () => {},
      };
      globalThis.fetch = async () => {
        requests++;
        const status = requests <= 5 ? 401 : requests <= 7 ? 429 : 200;
        return { status, headers: { get: () => status === 200 ? "session=token; HttpOnly; Secure; SameSite=Lax" : null }, json: async () => ({ authenticated: true }) };
      };
      const app = { listen: async () => {}, close: async () => {}, getHttpServer: () => ({ address: () => ({ port: 1 }) }) };
      Module._load = function (name, parent, main) {
        if (name.endsWith("/common/database.js")) return { createDatabaseClient: () => db };
        if (name.endsWith("/modules/identidad/infraestructura/password.js")) return { hashPassword: async () => "hash" };
        if (name.endsWith("/app.js")) return { createApp: async () => app };
        if (name.endsWith("/modules/identidad/aplicacion/session-service.js")) return { authenticateSession: async () => "account" };
        return original.apply(this, arguments);
      };
    `,
    );
    const result = spawnSync(
      process.execPath,
      [
        "--unhandled-rejections=warn",
        "--require",
        preload,
        "scripts/fixtures/login-http-postgres-probe.cjs",
      ],
      {
        encoding: "utf8",
        env: {
          ...process.env,
          FIREGUARD_TEST_ISOLATED: "1",
          FIREGUARD_TEST_DATABASE_URL: "postgresql://example.invalid/test",
          APP_DATABASE_URL: "postgresql://api@example.invalid/test",
          RUNTIME_DIR: dir,
        },
      },
    );
    assert.ifError(result.error);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /cleanup failure/);
    // The checks themselves passed, so cleanup alone caused the exit code.
    assert.doesNotMatch(result.stderr, /AssertionError/);
    const bothFailed = spawnSync(
      process.execPath,
      [
        "--unhandled-rejections=warn",
        "--require",
        preload,
        "scripts/fixtures/login-http-postgres-probe.cjs",
      ],
      {
        encoding: "utf8",
        env: {
          ...process.env,
          FIREGUARD_TEST_ISOLATED: "1",
          FIREGUARD_TEST_DATABASE_URL: "postgresql://example.invalid/test",
          APP_DATABASE_URL: "postgresql://api@example.invalid/test",
          RUNTIME_DIR: dir,
          FAIL_SETUP: "1",
        },
      },
    );
    assert.ifError(bothFailed.error);
    assert.notEqual(bothFailed.status, 0);
    assert.match(bothFailed.stderr, /setup failure/);
    assert.match(bothFailed.stderr, /cleanup failure/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
