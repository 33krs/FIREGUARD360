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
    const prisma = (args, url = databaseUrl) =>
      spawnSync(
        process.execPath,
        [path.join(api, "node_modules/prisma/build/index.js"), ...args],
        {
          cwd: api,
          env: { ...env, DATABASE_URL: url },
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
    const runtimeDir = fs.mkdtempSync(
      path.join(os.tmpdir(), "fireguard-runtime-"),
    );
    t.after(() => fs.rmSync(runtimeDir, { recursive: true, force: true }));
    const generation = prisma(["generate"], "");
    assert.ifError(generation.error);
    assert.equal(generation.status, 0, "Prisma client generation failed");
    const build = spawnSync(
      process.execPath,
      [
        require.resolve("typescript/bin/tsc"),
        "-p",
        path.join(api, "tsconfig.json"),
        "--outDir",
        runtimeDir,
      ],
      {
        cwd: api,
        env: { ...env, DATABASE_URL: "" },
        encoding: "utf8",
        timeout: 60000,
      },
    );
    assert.ifError(build.error);
    assert.equal(build.status, 0, "API runtime build failed");
    fs.symlinkSync(
      path.join(api, "node_modules"),
      path.join(runtimeDir, "node_modules"),
      "dir",
    );
    const runtime = spawnSync(
      process.execPath,
      [
        "-e",
        `const { createDatabaseClient } = require('./database.js'); const client = createDatabaseClient(process.env.DATABASE_URL); client.$queryRaw\`SELECT 1\`.then((rows) => { if (rows.length !== 1) process.exitCode = 1; }).catch(() => { process.exitCode = 1; }).finally(() => client.$disconnect());`,
      ],
      {
        cwd: runtimeDir,
        env: { ...env, DATABASE_URL: databaseUrl },
        encoding: "utf8",
        timeout: 30000,
      },
    );
    assert.ifError(runtime.error);
    assert.equal(
      runtime.status,
      0,
      "Runtime client could not query the isolated database",
    );
    const deliveryProbe = spawnSync(
      process.execPath,
      [
        path.join(
          __dirname,
          "../scripts/fixtures/invitation-delivery-probe.cjs",
        ),
      ],
      {
        env: { ...env, DATABASE_URL: databaseUrl, RUNTIME_DIR: runtimeDir },
        encoding: "utf8",
        timeout: 60000,
      },
    );
    assert.ifError(deliveryProbe.error);
    assert.equal(
      deliveryProbe.status,
      0,
      `Invitation delivery probe failed: ${deliveryProbe.stderr}`,
    );
    const loginProbe = spawnSync(
      process.execPath,
      [path.join(__dirname, "../scripts/fixtures/login-service-probe.cjs")],
      {
        env: { ...env, DATABASE_URL: databaseUrl, RUNTIME_DIR: runtimeDir },
        encoding: "utf8",
        timeout: 60000,
      },
    );
    assert.ifError(loginProbe.error);
    assert.equal(
      loginProbe.status,
      0,
      `Login service probe failed: ${loginProbe.stderr}`,
    );
    const sessionProbe = spawnSync(
      process.execPath,
      [path.join(__dirname, "../scripts/fixtures/session-service-probe.cjs")],
      {
        env: { ...env, DATABASE_URL: databaseUrl, RUNTIME_DIR: runtimeDir },
        encoding: "utf8",
        timeout: 60000,
      },
    );
    assert.ifError(sessionProbe.error);
    assert.equal(
      sessionProbe.status,
      0,
      `Session service probe failed: ${sessionProbe.stderr}`,
    );
    const guardProbe = spawnSync(
      process.execPath,
      [
        path.join(
          __dirname,
          "../scripts/fixtures/session-guard-postgres-probe.cjs",
        ),
      ],
      {
        env: { ...env, DATABASE_URL: databaseUrl, RUNTIME_DIR: runtimeDir },
        encoding: "utf8",
        timeout: 60000,
      },
    );
    assert.ifError(guardProbe.error);
    assert.equal(
      guardProbe.status,
      0,
      `Session guard HTTP probe failed: ${guardProbe.stderr}`,
    );
    const roleProbe = spawnSync(
      process.execPath,
      [path.join(__dirname, "../scripts/fixtures/role-permission-probe.cjs")],
      {
        env: { ...env, DATABASE_URL: databaseUrl, RUNTIME_DIR: runtimeDir },
        encoding: "utf8",
        timeout: 60000,
      },
    );
    assert.ifError(roleProbe.error);
    assert.equal(
      roleProbe.status,
      0,
      `Role permission probe failed: ${roleProbe.stderr}`,
    );
    const scopeProbe = spawnSync(
      process.execPath,
      [
        path.join(
          __dirname,
          "../scripts/fixtures/organization-scope-probe.cjs",
        ),
      ],
      {
        env: { ...env, DATABASE_URL: databaseUrl, RUNTIME_DIR: runtimeDir },
        encoding: "utf8",
        timeout: 60000,
      },
    );
    assert.ifError(scopeProbe.error);
    assert.equal(
      scopeProbe.status,
      0,
      `Organization scope probe failed: ${scopeProbe.stderr}`,
    );
    const auditProbe = spawnSync(
      process.execPath,
      [path.join(__dirname, "../scripts/fixtures/audit-probe.cjs")],
      {
        env: { ...env, DATABASE_URL: databaseUrl, RUNTIME_DIR: runtimeDir },
        encoding: "utf8",
        timeout: 60000,
      },
    );
    assert.ifError(auditProbe.error);
    assert.equal(
      auditProbe.status,
      0,
      `Audit probe failed: ${auditProbe.stderr}`,
    );
    const outboxProbe = spawnSync(
      process.execPath,
      [path.join(__dirname, "../scripts/fixtures/invitation-outbox-probe.cjs")],
      {
        env: { ...env, DATABASE_URL: databaseUrl, RUNTIME_DIR: runtimeDir },
        encoding: "utf8",
        timeout: 60000,
      },
    );
    assert.ifError(outboxProbe.error);
    assert.equal(
      outboxProbe.status,
      0,
      `Invitation outbox probe failed: ${outboxProbe.stderr}`,
    );
    const acceptanceProbe = spawnSync(
      process.execPath,
      [
        path.join(
          __dirname,
          "../scripts/fixtures/invitation-acceptance-probe.cjs",
        ),
      ],
      {
        env: { ...env, DATABASE_URL: databaseUrl, RUNTIME_DIR: runtimeDir },
        encoding: "utf8",
        timeout: 60000,
      },
    );
    assert.ifError(acceptanceProbe.error);
    assert.equal(
      acceptanceProbe.status,
      0,
      `Invitation acceptance probe failed: ${acceptanceProbe.stderr}`,
    );
    const bootstrap = spawnSync(
      process.execPath,
      [path.join(__dirname, "../scripts/fixtures/bootstrap-probe.cjs")],
      {
        env: { ...env, DATABASE_URL: databaseUrl, RUNTIME_DIR: runtimeDir },
        encoding: "utf8",
        timeout: 30000,
      },
    );
    assert.ifError(bootstrap.error);
    assert.equal(bootstrap.status, 0, "Administrator bootstrap probe failed");
    const command = spawnSync(
      process.execPath,
      [
        path.join(
          __dirname,
          "../scripts/fixtures/bootstrap-cli-integration.cjs",
        ),
      ],
      {
        env: { ...env, DATABASE_URL: databaseUrl, RUNTIME_DIR: runtimeDir },
        encoding: "utf8",
        timeout: 60000,
      },
    );
    assert.ifError(command.error);
    assert.equal(command.status, 0, "Administrator command integration failed");
    const timezoneProbe = spawnSync(
      process.execPath,
      [path.join(__dirname, "../scripts/fixtures/database-timezone-probe.cjs")],
      {
        env: { ...env, DATABASE_URL: databaseUrl, RUNTIME_DIR: runtimeDir },
        encoding: "utf8",
        timeout: 60000,
      },
    );
    assert.ifError(timezoneProbe.error);
    assert.equal(
      timezoneProbe.status,
      0,
      `Database time zone probe failed: ${timezoneProbe.stderr}`,
    );
    const exposureProbe = spawnSync(
      process.execPath,
      [path.join(__dirname, "../scripts/fixtures/login-exposure-probe.cjs")],
      {
        env: { ...env, DATABASE_URL: databaseUrl, RUNTIME_DIR: runtimeDir },
        encoding: "utf8",
        timeout: 60000,
      },
    );
    assert.ifError(exposureProbe.error);
    assert.equal(
      exposureProbe.status,
      0,
      `Login exposure probe failed: ${exposureProbe.stderr}`,
    );
    const issuanceProbe = spawnSync(
      process.execPath,
      [
        path.join(
          __dirname,
          "../scripts/fixtures/invitation-issuance-probe.cjs",
        ),
      ],
      {
        env: { ...env, DATABASE_URL: databaseUrl, RUNTIME_DIR: runtimeDir },
        encoding: "utf8",
        timeout: 60000,
      },
    );
    assert.ifError(issuanceProbe.error);
    assert.equal(
      issuanceProbe.status,
      0,
      `Invitation issuance probe failed: ${issuanceProbe.stderr}`,
    );
    const acceptanceExposureProbe = spawnSync(
      process.execPath,
      [
        path.join(
          __dirname,
          "../scripts/fixtures/acceptance-exposure-probe.cjs",
        ),
      ],
      {
        env: { ...env, DATABASE_URL: databaseUrl, RUNTIME_DIR: runtimeDir },
        encoding: "utf8",
        timeout: 60000,
      },
    );
    assert.ifError(acceptanceExposureProbe.error);
    assert.equal(
      acceptanceExposureProbe.status,
      0,
      `Acceptance exposure probe failed: ${acceptanceExposureProbe.stderr}`,
    );
    const revocationProbe = spawnSync(
      process.execPath,
      [
        path.join(
          __dirname,
          "../scripts/fixtures/invitation-revocation-probe.cjs",
        ),
      ],
      {
        env: { ...env, DATABASE_URL: databaseUrl, RUNTIME_DIR: runtimeDir },
        encoding: "utf8",
        timeout: 60000,
      },
    );
    assert.ifError(revocationProbe.error);
    assert.equal(
      revocationProbe.status,
      0,
      `Invitation revocation probe failed: ${revocationProbe.stderr}`,
    );
    const memberProbe = spawnSync(
      process.execPath,
      [path.join(__dirname, "../scripts/fixtures/member-removal-probe.cjs")],
      {
        env: { ...env, DATABASE_URL: databaseUrl, RUNTIME_DIR: runtimeDir },
        encoding: "utf8",
        timeout: 60000,
      },
    );
    assert.ifError(memberProbe.error);
    assert.equal(
      memberProbe.status,
      0,
      `Member removal probe failed: ${memberProbe.stderr}`,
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

    const sql = (statement, database = "fireguard_test") =>
      docker([
        "exec",
        name,
        "psql",
        "-v",
        "ON_ERROR_STOP=1",
        "-U",
        "fireguard_test",
        "-d",
        database,
        "-c",
        statement,
      ]);
    const fixtureCounts = () => {
      const result = sql(
        `SELECT (SELECT count(*) FROM "Account"), (SELECT count(*) FROM "Session"), (SELECT count(*) FROM "LoginAttempt")`,
      );
      assert.equal(result.status, 0, result.stderr);
      return result.stdout;
    };
    const runHttpProbe = () =>
      spawnSync(
        process.execPath,
        [
          path.join(
            __dirname,
            "../scripts/fixtures/login-http-postgres-probe.cjs",
          ),
        ],
        {
          env: {
            ...env,
            FIREGUARD_TEST_ISOLATED: "1",
            FIREGUARD_TEST_DATABASE_URL: databaseUrl,
            RUNTIME_DIR: runtimeDir,
          },
          encoding: "utf8",
          timeout: 60000,
        },
      );
    const beforeHttpProbe = fixtureCounts();
    const successfulHttpProbe = runHttpProbe();
    assert.ifError(successfulHttpProbe.error);
    assert.equal(successfulHttpProbe.status, 0, successfulHttpProbe.stderr);
    assert.equal(fixtureCounts(), beforeHttpProbe);
    if (process.env.FIREGUARD_BROWSER_INTEGRATION === "1") {
      const browserProbe = spawnSync(
        process.execPath,
        [
          path.join(
            __dirname,
            "../scripts/fixtures/login-browser-postgres-probe.cjs",
          ),
        ],
        {
          env: {
            ...env,
            FIREGUARD_TEST_ISOLATED: "1",
            FIREGUARD_TEST_DATABASE_URL: databaseUrl,
            RUNTIME_DIR: runtimeDir,
          },
          encoding: "utf8",
          timeout: 60000,
        },
      );
      assert.ifError(browserProbe.error);
      assert.equal(browserProbe.status, 0, browserProbe.stderr);
      assert.equal(fixtureCounts(), beforeHttpProbe);
    }
    const trigger = sql(
      `CREATE SEQUENCE probe_trigger_hits; CREATE FUNCTION reject_probe_session() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN PERFORM nextval('probe_trigger_hits'); RAISE EXCEPTION 'forced session failure'; END; $$; CREATE TRIGGER reject_probe_session BEFORE INSERT ON "Session" FOR EACH ROW EXECUTE FUNCTION reject_probe_session()`,
    );
    assert.equal(trigger.status, 0, trigger.stderr);
    try {
      const failedHttpProbe = runHttpProbe();
      assert.ifError(failedHttpProbe.error);
      assert.equal(failedHttpProbe.signal, null);
      assert.equal(failedHttpProbe.status, 1);
      const hit = sql(`SELECT is_called FROM probe_trigger_hits`);
      assert.equal(hit.status, 0, hit.stderr);
      assert.match(hit.stdout, /^\s*t\s*$/m);
      assert.equal(fixtureCounts(), beforeHttpProbe);
    } finally {
      const dropTrigger = sql(
        `DROP TRIGGER reject_probe_session ON "Session"; DROP FUNCTION reject_probe_session(); DROP SEQUENCE probe_trigger_hits`,
      );
      assert.equal(dropTrigger.status, 0, dropTrigger.stderr);
    }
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

    const invitation = sql(
      `INSERT INTO "Invitation" ("id", "organizationId", "emailCanonical", "role", "tokenHash", "expiresAt") VALUES ('00000000-0000-4000-8000-000000000040', '00000000-0000-4000-8000-000000000001', 'invitee@example.invalid', 'Consulta', 'test-digest', '2030-01-01')`,
    );
    assert.equal(invitation.status, 0, "Could not persist invitation");
    const duplicateToken = sql(
      `INSERT INTO "Invitation" ("id", "organizationId", "emailCanonical", "role", "tokenHash", "expiresAt") VALUES ('00000000-0000-4000-8000-000000000041', '00000000-0000-4000-8000-000000000002', 'other@example.invalid', 'Consulta', 'test-digest', '2030-01-01')`,
    );
    assert.notEqual(duplicateToken.status, 0);
    assert.match(duplicateToken.stderr, /Invitation_tokenHash_key/);
    const orphanInvitation = sql(
      `INSERT INTO "Invitation" ("id", "organizationId", "emailCanonical", "role", "tokenHash", "expiresAt") VALUES ('00000000-0000-4000-8000-000000000042', '00000000-0000-4000-8000-000000000099', 'other@example.invalid', 'Consulta', 'other-digest', '2030-01-01')`,
    );
    assert.notEqual(orphanInvitation.status, 0);
    assert.match(orphanInvitation.stderr, /Invitation_organizationId_fkey/);

    // Verify the upgrade separately from the clean-install database above.
    assert.equal(sql('CREATE DATABASE "fireguard_upgrade"').status, 0);
    const upgradeUrl = databaseUrl.replace(
      /\/fireguard_test$/,
      "/fireguard_upgrade",
    );
    const initialSql = fs.readFileSync(
      path.join(api, "prisma/migrations/0_init/migration.sql"),
      "utf8",
    );
    assert.equal(sql(initialSql, "fireguard_upgrade").status, 0);
    const legacy = sql(
      `
      INSERT INTO "Organization" ("id", "name") VALUES
        ('00000000-0000-4000-8000-000000000001', 'First'),
        ('00000000-0000-4000-8000-000000000002', 'Second');
      INSERT INTO "User" ("id", "organizationId") VALUES
        ('00000000-0000-4000-8000-000000000014', '00000000-0000-4000-8000-000000000001');
    `,
      "fireguard_upgrade",
    );
    assert.equal(legacy.status, 0, "Failed to seed legacy membership");
    const markInitial = prisma(
      ["migrate", "resolve", "--applied", "0_init"],
      upgradeUrl,
    );
    assert.ifError(markInitial.error);
    assert.equal(markInitial.status, 0, "Could not register initial migration");
    const identitySql = fs.readFileSync(
      path.join(api, "prisma/migrations/1_identity/migration.sql"),
      "utf8",
    );
    assert.equal(sql(identitySql, "fireguard_upgrade").status, 0);
    assert.equal(
      sql(
        `INSERT INTO "Account" ("id", "emailCanonical") VALUES ('00000000-0000-4000-8000-000000000030', 'legacy@example.invalid')`,
        "fireguard_upgrade",
      ).status,
      0,
    );
    const markIdentity = prisma(
      ["migrate", "resolve", "--applied", "1_identity"],
      upgradeUrl,
    );
    assert.ifError(markIdentity.error);
    assert.equal(markIdentity.status, 0);
    const dataSnapshot = () => {
      const result = sql(
        `SELECT md5(json_build_array(
        (SELECT json_agg(t ORDER BY t.id) FROM "Organization" t),
        (SELECT json_agg(t ORDER BY t.id) FROM "Asset" t),
        (SELECT json_agg(t ORDER BY t.id) FROM "User" t),
        (SELECT json_agg(t ORDER BY t.id) FROM (SELECT "id", "emailCanonical" FROM "Account") t)
      )::text)`,
        "fireguard_upgrade",
      );
      assert.equal(result.status, 0, result.stderr);
      return result.stdout;
    };
    const beforeCredentialMigration = dataSnapshot();
    const upgrade = prisma(["migrate", "deploy"], upgradeUrl);
    assert.ifError(upgrade.error);
    assert.equal(upgrade.status, 0, "Identity migration failed on seeded data");
    assert.equal(dataSnapshot(), beforeCredentialMigration);
    const legacyAccount = sql(
      `SELECT count(*) FROM "Account" WHERE "id" = '00000000-0000-4000-8000-000000000030' AND "emailCanonical" = 'legacy@example.invalid' AND "passwordHash" IS NULL`,
      "fireguard_upgrade",
    );
    assert.equal(legacyAccount.status, 0);
    assert.match(legacyAccount.stdout, /\b1\b/);
    const preserved = sql(
      `SELECT count(*) FROM "User" WHERE "id" = '00000000-0000-4000-8000-000000000014' AND "accountId" IS NULL AND "role" = 'Consulta'`,
      "fireguard_upgrade",
    );
    assert.equal(preserved.status, 0);
    assert.match(preserved.stdout, /\b1\b/);
    const memberships = sql(
      `
      INSERT INTO "Account" ("id", "emailCanonical") VALUES ('00000000-0000-4000-8000-000000000020', 'example@example.invalid');
      UPDATE "User" SET "accountId" = '00000000-0000-4000-8000-000000000020' WHERE "id" = '00000000-0000-4000-8000-000000000014';
      INSERT INTO "User" ("id", "organizationId", "accountId") VALUES ('00000000-0000-4000-8000-000000000015', '00000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-000000000020');
    `,
      "fireguard_upgrade",
    );
    assert.equal(
      memberships.status,
      0,
      "One account should belong to multiple organizations",
    );
    const duplicateMembership = sql(
      `INSERT INTO "User" ("id", "organizationId", "accountId") VALUES ('00000000-0000-4000-8000-000000000016', '00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000020')`,
      "fireguard_upgrade",
    );
    assert.notEqual(duplicateMembership.status, 0);
    assert.match(
      duplicateMembership.stderr,
      /User_organizationId_accountId_key/,
    );
    const missingAccount = sql(
      `INSERT INTO "User" ("id", "organizationId", "accountId") VALUES ('00000000-0000-4000-8000-000000000017', '00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000099')`,
      "fireguard_upgrade",
    );
    assert.notEqual(missingAccount.status, 0);
    assert.match(missingAccount.stderr, /User_accountId_fkey/);
    const duplicateEmail = sql(
      `INSERT INTO "Account" ("id", "emailCanonical") VALUES ('00000000-0000-4000-8000-000000000021', 'example@example.invalid')`,
      "fireguard_upgrade",
    );
    assert.notEqual(duplicateEmail.status, 0);
    assert.match(duplicateEmail.stderr, /Account_emailCanonical_key/);
    const accountDeletion = sql(
      `DELETE FROM "Account" WHERE "id" = '00000000-0000-4000-8000-000000000020'`,
      "fireguard_upgrade",
    );
    assert.notEqual(accountDeletion.status, 0);
    assert.match(accountDeletion.stderr, /User_accountId_fkey/);
    const scopedRoles = sql(
      `UPDATE "User" SET "role" = 'Operador' WHERE "id" = '00000000-0000-4000-8000-000000000015'; SELECT count(*) FROM "User" WHERE "accountId" = '00000000-0000-4000-8000-000000000020' AND (("organizationId" = '00000000-0000-4000-8000-000000000001' AND "role" = 'Consulta') OR ("organizationId" = '00000000-0000-4000-8000-000000000002' AND "role" = 'Operador'))`,
      "fireguard_upgrade",
    );
    assert.equal(scopedRoles.status, 0);
    assert.match(scopedRoles.stdout, /\b2\b/);
  },
);
