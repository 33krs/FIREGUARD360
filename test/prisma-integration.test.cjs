const test = require("node:test");
const assert = require("node:assert/strict");
const { randomBytes } = require("node:crypto");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

test(
  "I-13: apply the initial migration to a clean PostgreSQL database",
  { skip: process.env.FIREGUARD_DB_INTEGRATION !== "1", timeout: 90000 },
  async (t) => {
    assert.equal(
      process.env.FIREGUARD_TEST_ISOLATED,
      "1",
      "Run integration tests through pnpm test:integration",
    );
    const api = path.resolve(__dirname, "../apps/api");
    const suffix = randomBytes(12).toString("hex");
    const name = `fireguard-i13-${suffix}`;
    const password = randomBytes(24).toString("hex");
    const dockerConfig = fs.mkdtempSync(
      path.join(os.tmpdir(), "fireguard-docker-"),
    );
    const overrides = {
      HOME: dockerConfig,
      XDG_CONFIG_HOME: dockerConfig,
      XDG_RUNTIME_DIR: dockerConfig,
      DOCKER_CONFIG: dockerConfig,
      DOCKER_CONTEXT: "",
      DOCKER_HOST: "unix:///var/run/docker.sock",
      DOCKER_AUTH_CONFIG: "",
      DOCKER_CERT_PATH: "",
      DOCKER_TLS_VERIFY: "",
      DOCKER_TLS: "",
      TESTCONTAINERS_HOST_OVERRIDE: "127.0.0.1",
      TESTCONTAINERS_DOCKER_SOCKET_OVERRIDE: "/var/run/docker.sock",
      TESTCONTAINERS_RYUK_DISABLED: "true",
      TESTCONTAINERS_REUSE_ENABLE: "false",
      TESTCONTAINERS_HUB_IMAGE_NAME_PREFIX: "",
      DEBUG: "",
    };
    const previous = Object.fromEntries(
      Object.keys(overrides).map((key) => [key, process.env[key]]),
    );
    Object.assign(process.env, overrides);
    const { PostgreSqlContainer } = require("@testcontainers/postgresql");
    const { PullPolicy } = require("testcontainers");
    const env = {
      ...process.env,
      POSTGRES_USER: "fireguard_test",
      POSTGRES_DB: "fireguard_test",
      POSTGRES_PASSWORD: password,
      CHECKPOINT_DISABLE: "1",
      ...overrides,
    };
    const docker = (args, timeout = 15000) =>
      spawnSync("docker", ["--host", "unix:///var/run/docker.sock", ...args], {
        env,
        encoding: "utf8",
        timeout,
      });
    let container;
    t.after(async () => {
      try {
        let stopError;
        try {
          if (container) await container.stop();
        } catch (error) {
          stopError = error;
        }
        const inspect = docker([
          "inspect",
          "--format",
          "{{.State.Status}}",
          name,
        ]);
        assert.ifError(inspect.error);
        if (inspect.status === 0) {
          const cleanup = docker(["rm", "--force", "--volumes", name]);
          assert.ifError(cleanup.error);
          assert.equal(
            cleanup.status,
            0,
            "Failed to remove isolated PostgreSQL container",
          );
        } else {
          assert.match(inspect.stderr, /no such (object|container)/i);
        }
        assert.ifError(stopError);
      } finally {
        for (const [key, value] of Object.entries(previous)) {
          if (value === undefined) delete process.env[key];
          else process.env[key] = value;
        }
        fs.rmSync(dockerConfig, { recursive: true, force: true });
      }
    });

    const builder = new PostgreSqlContainer("postgres:17.11")
      .withName(name)
      .withUsername("fireguard_test")
      .withPassword(password)
      .withDatabase("fireguard_test")
      .withAutoCleanup(false)
      .withPullPolicy(PullPolicy.neverPull());
    // Testcontainers 12.2.1 exposes no public host-IP binding API. Fail closed
    // if its pinned internal binding shape changes rather than exposing PostgreSQL.
    const bindings = builder.hostConfig?.PortBindings?.["5432/tcp"];
    assert.ok(Array.isArray(bindings) && bindings.length === 1);
    assert.equal(bindings[0].HostPort, "0");
    bindings[0].HostIp = "127.0.0.1";
    assert.deepEqual(bindings, [{ HostIp: "127.0.0.1", HostPort: "0" }]);
    container = await builder.start();
    assert.equal(container.getHost(), "127.0.0.1");
    const port = docker(["port", name, "5432/tcp"]);
    assert.equal(port.status, 0, "Could not determine test database port");
    const match = /^127\.0\.0\.1:(\d+)\s*$/.exec(port.stdout);
    assert.ok(match, "Database port is not bound to loopback");
    const databaseUrl = `postgresql://fireguard_test:${password}@127.0.0.1:${match[1]}/fireguard_test`;
    const prisma = (args) =>
      spawnSync(
        process.execPath,
        [path.join(api, "node_modules/prisma/build/index.js"), ...args],
        {
          cwd: api,
          env: { ...env, DATABASE_URL: databaseUrl },
          encoding: "utf8",
          timeout: 30000,
        },
      );
    const deploy = prisma(["migrate", "deploy"]);
    assert.ifError(deploy.error);
    assert.equal(
      deploy.status,
      0,
      "Migration deployment failed on the isolated database",
    );
    const diff = prisma([
      "migrate",
      "diff",
      "--from-config-datasource",
      "--to-schema",
      "prisma/schema.prisma",
      "--exit-code",
    ]);
    assert.ifError(diff.error);
    assert.equal(
      diff.status,
      0,
      "Migrated test database differs from Prisma schema",
    );

    const sql = (statement) =>
      docker([
        "exec",
        name,
        "psql",
        "-v",
        "ON_ERROR_STOP=1",
        "-U",
        "fireguard_test",
        "-d",
        "fireguard_test",
        "-c",
        statement,
      ]);
    const setup = sql(`
      INSERT INTO "Organization" ("id", "name") VALUES
        ('00000000-0000-4000-8000-000000000001', 'First'),
        ('00000000-0000-4000-8000-000000000002', 'Second');
      INSERT INTO "Asset" ("id", "organizationId", "code", "name") VALUES
        ('00000000-0000-4000-8000-000000000011', '00000000-0000-4000-8000-000000000001', 'A-1', 'One'),
        ('00000000-0000-4000-8000-000000000012', '00000000-0000-4000-8000-000000000002', 'A-1', 'Two');
    `);
    assert.equal(
      setup.status,
      0,
      "Could not create test organizations and assets",
    );
    const duplicate = sql(
      `INSERT INTO "Asset" ("id", "organizationId", "code", "name") VALUES ('00000000-0000-4000-8000-000000000013', '00000000-0000-4000-8000-000000000001', 'A-1', 'Duplicate')`,
    );
    assert.notEqual(
      duplicate.status,
      0,
      "Duplicate asset code was accepted within one organization",
    );
    assert.match(duplicate.stderr, /Asset_organizationId_code_key/);
    const orphan = sql(
      `INSERT INTO "User" ("id", "organizationId") VALUES ('00000000-0000-4000-8000-000000000014', '00000000-0000-4000-8000-000000000099')`,
    );
    assert.notEqual(
      orphan.status,
      0,
      "User without an organization was accepted",
    );
    assert.match(orphan.stderr, /User_organizationId_fkey/);
    const deletion = sql(
      `DELETE FROM "Organization" WHERE "id" = '00000000-0000-4000-8000-000000000001'`,
    );
    assert.notEqual(deletion.status, 0, "Organization with assets was deleted");
    assert.match(deletion.stderr, /Asset_organizationId_fkey/);
  },
);
