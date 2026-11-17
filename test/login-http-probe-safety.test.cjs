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

test("PostgreSQL login probe requires both isolation flag and test URL", () => {
  for (const variables of [
    { FIREGUARD_TEST_ISOLATED: "1" },
    { FIREGUARD_TEST_DATABASE_URL: "postgresql://example.invalid/test" },
  ]) {
    const env = { ...process.env };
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
