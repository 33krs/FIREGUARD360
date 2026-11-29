const test = require("node:test");
const assert = require("node:assert/strict");
const {
  localContainerTestEnvironment,
} = require("../scripts/local-container-test-env.cjs");

test("integration child receives only a local Docker environment and no ambient authentication", () => {
  const env = localContainerTestEnvironment("/tmp/fireguard-isolated-example");
  assert.equal(env.HOME, "/tmp/fireguard-isolated-example");
  assert.equal(env.DOCKER_CONFIG, "/tmp/fireguard-isolated-example");
  assert.equal(env.DOCKER_HOST, "unix:///var/run/docker.sock");
  assert.equal(env.TESTCONTAINERS_HOST_OVERRIDE, "127.0.0.1");
  assert.equal(env.FIREGUARD_TEST_ISOLATED, "1");
  for (const key of [
    "DOCKER_AUTH_CONFIG",
    "DOCKER_CERT_PATH",
    "DOCKER_TLS_VERIFY",
    "DATABASE_URL",
    "APP_DATABASE_URL",
    "PGPASSWORD",
  ]) {
    assert.equal(Object.hasOwn(env, key), false);
  }
});
