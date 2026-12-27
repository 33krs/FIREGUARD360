const test = require("node:test");
const assert = require("node:assert/strict");
const { Buffer } = require("node:buffer");
const { randomBytes } = require("node:crypto");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createRequire } = require("node:module");
const { runProbe } = require("../scripts/run-probe.cjs");

// The S3 server of docker-compose.yml. CI pulls it first: it is never pulled here.
const STORAGE_IMAGE = "pgsty/silo:RELEASE.2026-10-18T00-00-00Z";

// Checks against the shared test database, in the order they run. Each gets its
// own process and time limit (60 s unless stated).
const PROBES = [
  ["Invitation delivery", "invitation-delivery-probe.cjs"],
  ["Login service", "login-service-probe.cjs"],
  ["Session service", "session-service-probe.cjs"],
  ["Session guard HTTP", "session-guard-postgres-probe.cjs"],
  ["Role permission", "role-permission-probe.cjs"],
  ["Organization scope", "organization-scope-probe.cjs"],
  ["Audit", "audit-probe.cjs"],
  ["Invitation outbox", "invitation-outbox-probe.cjs"],
  ["Invitation acceptance", "invitation-acceptance-probe.cjs"],
  // The output of these two has always been left out of failures.
  [
    "Administrator bootstrap",
    "bootstrap-probe.cjs",
    { limit: 30000, showOutput: false },
  ],
  [
    "Administrator command",
    "bootstrap-cli-integration.cjs",
    { showOutput: false },
  ],
  ["Database time zone", "database-timezone-probe.cjs"],
  ["Login exposure", "login-exposure-probe.cjs"],
  ["Invitation issuance", "invitation-issuance-probe.cjs"],
  ["Acceptance exposure", "acceptance-exposure-probe.cjs"],
  ["Password acceptance", "invitation-password-probe.cjs"],
  ["Invitation revocation", "invitation-revocation-probe.cjs"],
  ["Member removal", "member-removal-probe.cjs"],
  ["Member role change", "member-role-probe.cjs"],
  ["Categories and places", "inventory-probe.cjs"],
  ["Assets", "asset-probe.cjs"],
  ["Asset list", "asset-list-probe.cjs"],
  ["Asset baja and deletion", "asset-decommission-probe.cjs"],
  ["Asset containers database", "asset-container-database-probe.cjs"],
  ["Asset carts", "asset-carts-probe.cjs"],
  ["Asset carts shapes", "asset-carts-shapes-probe.cjs"],
  ["QR codes", "qr-probe.cjs"],
  ["Label sheets", "label-probe.cjs", { limit: 120000 }],
  ["Photo storage", "photo-storage-probe.cjs"],
  ["Asset photos", "asset-photo-probe.cjs"],
  ["People", "people-probe.cjs"],
  ["People database", "people-database-probe.cjs"],
  ["People races", "people-races-probe.cjs", { limit: 120000 }],
  ["Person erasure", "person-erasure-probe.cjs"],
  ["Person erasure races", "person-erasure-races-probe.cjs"],
  ["Account erasure", "account-erasure-probe.cjs"],
  ["Movements", "movement-probe.cjs", { limit: 120000 }],
  ["Movements database", "movement-database-probe.cjs"],
  ["Movements races", "movement-races-probe.cjs", { limit: 120000 }],
  ["Maintenance database", "maintenance-database-probe.cjs"],
  ["Maintenance", "maintenance-probe.cjs", { limit: 180000 }],
  ["Alerts job", "alerts-probe.cjs"],
  ["Alerts boundaries", "alerts-boundaries-probe.cjs"],
  ["Alerts email", "alerts-email-probe.cjs", { limit: 180000 }],
  [
    "Alerts email boundaries",
    "alerts-email-boundaries-probe.cjs",
    { limit: 180000 },
  ],
  ["Inspections database", "inspection-database-probe.cjs"],
  ["Inspections", "inspection-probe.cjs", { limit: 180000 }],
  ["Inventory import", "import-probe.cjs", { limit: 120000 }],
  ["Session route", "session-route-probe.cjs"],
  ["App sign-in", "app-login-probe.cjs"],
  ["Queued actions", "sync-probe.cjs"],
  ["Access log", "access-log-probe.cjs"],
  ["Access log boundaries", "access-log-boundaries-probe.cjs"],
  ["Organization context", "organization-context-probe.cjs"],
  ["Row-level security", "row-level-security-probe.cjs"],
  ["Invitation page", "invitation-page-probe.cjs"],
  // Last: these empty the invitation outbox that earlier probes filled.
  ["Sender isolation", "sender-isolation-probe.cjs"],
  ["Invitation sending", "invitation-sending-probe.cjs"],
  ["Organization creation", "organization-creation-probe.cjs"],
  // Waits out the shutdown limit.
  ["Shutdown", "shutdown-probe.cjs", { limit: 120000 }],
  ["Alerts inbox", "alerts-inbox-probe.cjs"],
  ["Valuation", "valuation-probe.cjs"],
  ["Valuation boundaries", "valuation-boundaries-probe.cjs"],
  ["Inventory export", "export-probe.cjs"],
  ["Person sheet", "person-sheet-probe.cjs"],
  ["Asset history", "asset-history-probe.cjs"],
];

/** Group, name and key of the starting list, as the query below joins them. */
const STARTING_CATEGORIES = [
  ["MaterialMayor", "Carro bomba"],
  ["MaterialMayor", "Carro escala"],
  ["MaterialMayor", "Unidad de rescate"],
  ["MaterialMayor", "Vehículo"],
  ["MaterialMenor", "Generador"],
  ["MaterialMenor", "Manguera"],
  ["MaterialMenor", "Motobomba"],
  ["MaterialMenor", "Pitón"],
  ["EppEra", "Casco"],
  ["EppEra", "Cilindro"],
  ["EppEra", "ERA"],
  ["EppEra", "Máscara"],
  ["EppEra", "Uniforme estructural"],
]
  .map(([group, name]) => `${group}:${name}:${name.toLowerCase()}`)
  .join("|");

test(
  "I-13: apply the initial migration to a clean PostgreSQL database",
  // No overall limit here: it cannot interrupt a blocking step. Each has its own.
  { skip: process.env.FIREGUARD_DB_INTEGRATION !== "1" },
  async (t) => {
    assert.equal(
      process.env.FIREGUARD_TEST_ISOLATED,
      "1",
      "Run integration tests through pnpm test:integration",
    );
    const api = path.resolve(__dirname, "../apps/api");
    const suffix = randomBytes(12).toString("hex");
    const name = `fireguard-i13-${suffix}`;
    const storageName = `fireguard-i13-s3-${suffix}`;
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
    const { GenericContainer, PullPolicy, Wait } = require("testcontainers");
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
    let storageContainer;
    t.after(async () => {
      try {
        // One container failing to go away must not hide the other's failure.
        const failures = [];
        for (const [started, containerName, label] of [
          [container, name, "PostgreSQL"],
          [storageContainer, storageName, "S3"],
        ]) {
          try {
            let stopError;
            try {
              if (started) await started.stop();
            } catch (error) {
              stopError = error;
            }
            const inspect = docker([
              "inspect",
              "--format",
              "{{.State.Status}}",
              containerName,
            ]);
            assert.ifError(inspect.error);
            if (inspect.status === 0) {
              const cleanup = docker([
                "rm",
                "--force",
                "--volumes",
                containerName,
              ]);
              assert.ifError(cleanup.error);
              assert.equal(
                cleanup.status,
                0,
                `Failed to remove isolated ${label} container`,
              );
            } else {
              assert.match(inspect.stderr, /no such (object|container)/i);
            }
            assert.ifError(stopError);
          } catch (error) {
            failures.push(error);
          }
        }
        if (failures.length) throw failures[0];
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
    // An S3 server for the photos, on loopback like the database. The API gets
    // the root user: the probes need no narrower one.
    const storageUser = `fireguard${randomBytes(6).toString("hex")}`;
    const storagePassword = randomBytes(24).toString("hex");
    const storageBucket = "fireguard-test-photos";
    const storageBuilder = new GenericContainer(STORAGE_IMAGE)
      .withName(storageName)
      .withEnvironment({
        MINIO_ROOT_USER: storageUser,
        MINIO_ROOT_PASSWORD: storagePassword,
      })
      .withCommand(["server", "/data"])
      .withExposedPorts(9000)
      .withWaitStrategy(Wait.forHttp("/minio/health/live", 9000))
      .withAutoCleanup(false)
      .withPullPolicy(PullPolicy.neverPull());
    const storageBindings =
      storageBuilder.hostConfig?.PortBindings?.["9000/tcp"];
    assert.ok(Array.isArray(storageBindings) && storageBindings.length === 1);
    assert.equal(storageBindings[0].HostPort, "0");
    storageBindings[0].HostIp = "127.0.0.1";
    storageContainer = await storageBuilder.start();
    const storagePort = docker(["port", storageName, "9000/tcp"]);
    assert.equal(storagePort.status, 0, "Could not determine S3 test port");
    const storageMatch = /^127\.0\.0\.1:(\d+)\s*$/.exec(storagePort.stdout);
    assert.ok(storageMatch, "S3 port is not bound to loopback");
    Object.assign(env, {
      S3_ENDPOINT: `http://127.0.0.1:${storageMatch[1]}`,
      S3_BUCKET: storageBucket,
      S3_ACCESS_KEY_ID: storageUser,
      S3_SECRET_ACCESS_KEY: storagePassword,
    });
    const { S3Client, CreateBucketCommand } = createRequire(
      path.join(api, "package.json"),
    )("@aws-sdk/client-s3");
    const storageAdmin = new S3Client({
      endpoint: env.S3_ENDPOINT,
      region: "us-east-1",
      forcePathStyle: true,
      credentials: {
        accessKeyId: storageUser,
        secretAccessKey: storagePassword,
      },
      requestHandler: { connectionTimeout: 5000, requestTimeout: 15000 },
    });
    await storageAdmin.send(new CreateBucketCommand({ Bucket: storageBucket }));
    storageAdmin.destroy();

    const prisma = (args, url = databaseUrl, cwd = api) =>
      spawnSync(
        process.execPath,
        [path.join(api, "node_modules/prisma/build/index.js"), ...args],
        {
          cwd,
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
    // The API connects as a user that row-level security restricts.
    const apiPassword = randomBytes(16).toString("hex");
    const apiUser = docker([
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
      `CREATE ROLE fireguard_api LOGIN PASSWORD '${apiPassword}' IN ROLE fireguard_app`,
    ]);
    assert.equal(apiUser.status, 0, apiUser.stderr);
    const appDatabaseUrl = databaseUrl.replace(
      `fireguard_test:${password}@`,
      `fireguard_api:${apiPassword}@`,
    );
    assert.notEqual(appDatabaseUrl, databaseUrl);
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
    const { issueQrToken, readQrToken } = require(
      path.join(runtimeDir, "modules/inventario/dominio/qr-token.js"),
    );
    const { assetSearchKey } = require(
      path.join(runtimeDir, "modules/inventario/dominio/asset-list.js"),
    );
    fs.symlinkSync(
      path.join(api, "node_modules"),
      path.join(runtimeDir, "node_modules"),
      "dir",
    );
    const runtime = spawnSync(
      process.execPath,
      [
        "-e",
        `const { createDatabaseClient } = require('./common/database.js'); const client = createDatabaseClient(process.env.DATABASE_URL); client.$queryRaw\`SELECT 1\`.then((rows) => { if (rows.length !== 1) process.exitCode = 1; }).catch(() => { process.exitCode = 1; }).finally(() => client.$disconnect());`,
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
    // A named subtest per check. Stop at the first failure: later checks share
    // the database it may have left half changed.
    const check = async (title, body) => {
      let passed = false;
      await t.test(title, () => {
        body();
        passed = true;
      });
      assert.ok(passed, `Stopped after the failed check: ${title}`);
    };
    for (const [title, file, options] of PROBES)
      await check(title, () =>
        runProbe(title, path.join(__dirname, "../scripts/fixtures", file), {
          env: {
            ...env,
            DATABASE_URL: databaseUrl,
            APP_DATABASE_URL: appDatabaseUrl,
            RUNTIME_DIR: runtimeDir,
          },
          ...options,
        }),
      );
    if (process.env.FIREGUARD_BROWSER_INTEGRATION === "1")
      for (const [title, file, options] of [
        ["Invitation page browser", "invitation-page-browser-probe.cjs"],
        // These start the web's dev server as well.
        ["Web login browser", "web-login-browser-probe.cjs", { limit: 120000 }],
        [
          "Web inventory browser",
          "web-inventory-browser-probe.cjs",
          { limit: 120000 },
        ],
        [
          "Web asset list browser",
          "web-asset-list-browser-probe.cjs",
          { limit: 120000 },
        ],
        [
          "Web asset end browser",
          "web-asset-end-browser-probe.cjs",
          { limit: 120000 },
        ],
        ["Web carts browser", "web-carts-browser-probe.cjs", { limit: 120000 }],
        [
          "Web movements browser",
          "web-movements-browser-probe.cjs",
          { limit: 120000 },
        ],
        [
          "Web people browser",
          "web-people-browser-probe.cjs",
          { limit: 120000 },
        ],
        ["Web QR browser", "web-qr-browser-probe.cjs", { limit: 120000 }],
        [
          "Web photos browser",
          "web-photo-browser-probe.cjs",
          { limit: 120000 },
        ],
        [
          "Web labels browser",
          "web-label-browser-probe.cjs",
          { limit: 120000 },
        ],
        [
          "Web QR scan browser",
          "web-qr-scan-browser-probe.cjs",
          { limit: 120000 },
        ],
        [
          "Web import browser",
          "web-import-browser-probe.cjs",
          { limit: 120000 },
        ],
        [
          "Web maintenance browser",
          "web-maintenance-browser-probe.cjs",
          { limit: 180000 },
        ],
        [
          "Web orders browser",
          "web-orders-browser-probe.cjs",
          { limit: 180000 },
        ],
        [
          "Web inspections browser",
          "web-inspections-browser-probe.cjs",
          { limit: 180000 },
        ],
        [
          "Web alerts browser",
          "web-alerts-browser-probe.cjs",
          { limit: 180000 },
        ],
        [
          "Web discrepancies browser",
          "web-discrepancies-browser-probe.cjs",
          { limit: 180000 },
        ],
        [
          "Web valuation browser",
          "web-valuation-browser-probe.cjs",
          { limit: 180000 },
        ],
      ])
        await check(title, () =>
          runProbe(title, path.join(__dirname, "../scripts/fixtures", file), {
            env: {
              ...env,
              DATABASE_URL: databaseUrl,
              APP_DATABASE_URL: appDatabaseUrl,
              RUNTIME_DIR: runtimeDir,
            },
            ...options,
          }),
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
            APP_DATABASE_URL: appDatabaseUrl,
            RUNTIME_DIR: runtimeDir,
          },
          encoding: "utf8",
          timeout: 60000,
          killSignal: "SIGKILL",
        },
      );
    const beforeHttpProbe = fixtureCounts();
    await check("I-03: Login HTTP", () => {
      const successfulHttpProbe = runHttpProbe();
      assert.ifError(successfulHttpProbe.error);
      assert.equal(successfulHttpProbe.status, 0, successfulHttpProbe.stderr);
      assert.equal(fixtureCounts(), beforeHttpProbe);
    });
    if (process.env.FIREGUARD_BROWSER_INTEGRATION === "1")
      await check("Login browser", () => {
        runProbe(
          "Login browser",
          path.join(
            __dirname,
            "../scripts/fixtures/login-browser-postgres-probe.cjs",
          ),
          {
            env: {
              ...env,
              FIREGUARD_TEST_ISOLATED: "1",
              FIREGUARD_TEST_DATABASE_URL: databaseUrl,
              APP_DATABASE_URL: appDatabaseUrl,
              RUNTIME_DIR: runtimeDir,
            },
          },
        );
        assert.equal(fixtureCounts(), beforeHttpProbe);
      });
    await check("Login failure leaves no session", () => {
      const trigger = sql(
        `CREATE SEQUENCE probe_trigger_hits; GRANT USAGE ON SEQUENCE probe_trigger_hits TO fireguard_app; CREATE FUNCTION reject_probe_session() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN PERFORM nextval('probe_trigger_hits'); RAISE EXCEPTION 'forced session failure'; END; $$; CREATE TRIGGER reject_probe_session BEFORE INSERT ON "Session" FOR EACH ROW EXECUTE FUNCTION reject_probe_session()`,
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
    });
    // The identifiers of this section, numbered.
    const uuid = (n) =>
      `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
    /** Organization 1 or 2 has category 5x and place 6x. */
    const insertAsset = (n, organization, code, columns = {}) => {
      const row = {
        id: `'${uuid(n)}'`,
        organizationId: `'${uuid(organization)}'`,
        code: `'${code}'`,
        codeKey: `'${code.toLowerCase()}'`,
        name: `'Asset ${n}'`,
        categoryId: `'${uuid(50 + organization)}'`,
        placeId: `'${uuid(60 + organization)}'`,
        state: `'OPERATIVO'`,
        qrToken: `'${issueQrToken()}'`,
        ...columns,
      };
      const names = Object.keys(row).map((column) => `"${column}"`);
      return `INSERT INTO "Asset" (${names}) VALUES (${Object.values(row)})`;
    };
    const setup = sql(`
      INSERT INTO "Organization" ("id", "name") VALUES
        ('00000000-0000-4000-8000-000000000001', 'First'),
        ('00000000-0000-4000-8000-000000000002', 'Second');
      INSERT INTO "Category" ("id", "organizationId", "group", "name", "nameKey") VALUES
        ('${uuid(51)}', '${uuid(1)}', 'EppEra', 'ERA', 'era'),
        ('${uuid(52)}', '${uuid(2)}', 'EppEra', 'ERA', 'era');
      INSERT INTO "Place" ("id", "organizationId", "name", "nameKey") VALUES
        ('${uuid(61)}', '${uuid(1)}', 'Bodega', 'bodega'),
        ('${uuid(62)}', '${uuid(2)}', 'Bodega', 'bodega');
      ${insertAsset(11, 1, "A-1")};
      ${insertAsset(12, 2, "A-1")};
    `);
    assert.equal(
      setup.status,
      0,
      `Could not create test organizations and assets ${setup.stderr}`,
    );
    const refuses = (statement, constraint) => {
      const result = sql(statement);
      assert.notEqual(result.status, 0, `Accepted: ${statement}`);
      assert.match(result.stderr, new RegExp(`"${constraint}"`), statement);
    };
    // I-04: one code per organization, ignoring case, until it is deleted.
    refuses(insertAsset(13, 1, "a-1"), "Asset_organizationId_codeKey_key");
    const reused = sql(
      `UPDATE "Asset" SET "deletedAt" = now() WHERE "id" = '${uuid(11)}'; ${insertAsset(13, 1, "a-1")}`,
    );
    assert.equal(reused.status, 0, reused.stderr);
    refuses(insertAsset(15, 1, "A-1"), "Asset_organizationId_codeKey_key");
    // A category or a place of another organization cannot be referenced, and
    // one an asset uses cannot be removed.
    for (const [column, other] of [
      ["categoryId", uuid(52)],
      ["placeId", uuid(62)],
    ])
      refuses(
        insertAsset(16, 1, "B-1", { [column]: `'${other}'` }),
        `Asset_organizationId_${column}_fkey`,
      );
    refuses(
      `DELETE FROM "Category" WHERE "id" = '${uuid(51)}'`,
      "Asset_organizationId_categoryId_fkey",
    );
    refuses(
      `DELETE FROM "Place" WHERE "id" = '${uuid(61)}'`,
      "Asset_organizationId_placeId_fkey",
    );
    const most = "999999999999";
    for (const [columns, constraint] of [
      [{ cost: "-1" }, "Asset_cost_check"],
      [{ cost: "1000000000000" }, "Asset_cost_check"],
      [{ residualValue: "-1" }, "Asset_residualValue_check"],
      [{ cost: "10", residualValue: "11" }, "Asset_residualValue_check"],
      [{ residualValue: "1" }, "Asset_residualValue_check"],
      [{ usefulLifeMonths: "0" }, "Asset_usefulLifeMonths_check"],
      [{ usefulLifeMonths: "-1" }, "Asset_usefulLifeMonths_check"],
    ])
      refuses(insertAsset(16, 1, "B-1", columns), constraint);
    const limits = sql(
      `${insertAsset(16, 1, "B-1", { cost: most, residualValue: most, usefulLifeMonths: "1" })}; ${insertAsset(17, 1, "B-2", { cost: "0", residualValue: "0" })}`,
    );
    assert.equal(limits.status, 0, limits.stderr);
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
    // The migration gave both organizations that existed the starting list.
    const starting = sql(
      `SELECT "organizationId", string_agg("group" || ':' || "name" || ':' || "nameKey", '|' ORDER BY "group", "nameKey" COLLATE "C") FROM "Category" GROUP BY 1 ORDER BY 1`,
      "fireguard_upgrade",
    );
    assert.equal(starting.status, 0, starting.stderr);
    for (const organization of ["1", "2"])
      assert.ok(
        starting.stdout.includes(
          `00000000-0000-4000-8000-00000000000${organization} | ${STARTING_CATEGORIES}`,
        ),
        starting.stdout,
      );
    assert.match(starting.stdout, /\(2 rows\)/);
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

    const succeeds = (result) => {
      assert.ifError(result.error);
      assert.equal(result.status, 0, result.stderr);
      return result.stdout;
    };
    /**
     * A Prisma project holding the migrations as they were before `first`, and
     * an empty database to apply them to.
     */
    const databaseBefore = (first, database) => {
      const earlier = fs.mkdtempSync(
        path.join(os.tmpdir(), "fireguard-earlier-"),
      );
      t.after(() => fs.rmSync(earlier, { recursive: true, force: true }));
      fs.cpSync(path.join(api, "prisma"), path.join(earlier, "prisma"), {
        recursive: true,
      });
      fs.copyFileSync(
        path.join(api, "prisma.config.ts"),
        path.join(earlier, "prisma.config.ts"),
      );
      fs.symlinkSync(
        path.join(api, "node_modules"),
        path.join(earlier, "node_modules"),
        "dir",
      );
      const migrations = path.join(earlier, "prisma/migrations");
      for (const entry of fs.readdirSync(migrations, { withFileTypes: true }))
        if (entry.isDirectory() && entry.name >= first)
          fs.rmSync(path.join(migrations, entry.name), { recursive: true });

      assert.equal(sql(`CREATE DATABASE "${database}"`).status, 0);
      const url = databaseUrl.replace(/\/fireguard_test$/, `/${database}`);
      succeeds(prisma(["migrate", "deploy"], url, earlier));
      return url;
    };

    await check("Assets migration refuses a database with assets", () => {
      const url = databaseBefore("9b_", "fireguard_assets");
      succeeds(
        sql(
          `INSERT INTO "Organization" ("id", "name") VALUES ('${uuid(1)}', 'First');
           INSERT INTO "Asset" ("id", "organizationId", "code", "name") VALUES ('${uuid(11)}', '${uuid(1)}', 'A-1', 'One')`,
          "fireguard_assets",
        ),
      );
      const state = () => {
        const schema = succeeds(
          docker([
            "exec",
            name,
            "pg_dump",
            "--schema-only",
            "-U",
            "fireguard_test",
            "-d",
            "fireguard_assets",
          ]),
        );
        const data = succeeds(
          sql(
            `SELECT (SELECT json_agg(t) FROM "Organization" t), (SELECT json_agg(t) FROM "Asset" t)`,
            "fireguard_assets",
          ),
        );
        assert.match(schema, /CREATE TABLE public\."Asset"/);
        assert.match(data, /"A-1"/);
        // pg_dump guards its output with a key that is new every time.
        return schema.replace(/^\\(un)?restrict .*$/gm, "") + data;
      };
      const unchanged = state();
      const refused = prisma(["migrate", "deploy"], url);
      assert.ifError(refused.error);
      assert.notEqual(refused.status, 0, "The assets migration ran");
      assert.match(
        refused.stdout + refused.stderr,
        /"Asset" has rows[\s\S]*Nothing was changed/,
      );
      assert.equal(
        state(),
        unchanged,
        "The refused migration changed something",
      );
      // Once the rows are gone, the operator can apply it.
      succeeds(sql('DELETE FROM "Asset"', "fireguard_assets"));
      succeeds(
        prisma(
          ["migrate", "resolve", "--rolled-back", "9b_inventory_assets"],
          url,
        ),
      );
      succeeds(prisma(["migrate", "deploy"], url));
    });

    // Every letter the migration folds with `translate`, in both cases.
    const SPANISH_LETTERS = "áàäâéèëêíìïîóòöôúùüûñÁÀÄÂÉÈËÊÍÌÏÎÓÒÖÔÚÙÜÛÑ";
    await check("Search key migration folds each asset that exists", () => {
      const database = "fireguard_search";
      const url = databaseBefore("9d_", database);
      succeeds(
        sql(
          `INSERT INTO "Organization" ("id", "name") VALUES ('${uuid(1)}', 'x');
           INSERT INTO "Category" ("id", "organizationId", "group", "name", "nameKey") VALUES ('${uuid(51)}', '${uuid(1)}', 'EppEra', 'x', 'x');
           INSERT INTO "Place" ("id", "organizationId", "name", "nameKey") VALUES ('${uuid(61)}', '${uuid(1)}', 'x', 'x');
           ${[
             ["ÁR-1", "Cañería de Reserva", null],
             ["BX-04", "Pitón de 38", "SN-1"],
             ["Ñ-9", "ÑANDÚ", "Ü-2"],
             ["z", "plain", null],
             ["LTR-1", SPANISH_LETTERS, null],
           ]
             .map(
               ([code, assetName, serial], index) =>
                 `INSERT INTO "Asset" ("id", "organizationId", "code", "codeKey", "name", "categoryId", "placeId", "state", "serialNumber", "qrToken") VALUES ('${uuid(10 + index)}', '${uuid(1)}', '${code}', '${code.toLowerCase()}', '${assetName}', '${uuid(51)}', '${uuid(61)}', 'OPERATIVO', ${serial ? `'${serial}'` : "NULL"}, '${issueQrToken()}');`,
             )
             .join("\n")}`,
          database,
        ),
      );
      succeeds(prisma(["migrate", "deploy"], url));
      const keys = succeeds(
        sql(
          `SELECT "code" || ' = ' || "searchKey" FROM "Asset" ORDER BY "code"`,
          database,
        ),
      );
      for (const expected of [
        "ÁR-1 = ar-1 caneria de reserva",
        "BX-04 = bx-04 piton de 38 sn-1",
        "Ñ-9 = n-9 nandu u-2",
        "z = z plain",
        // As the application folds it, which is what searches are made with.
        `LTR-1 = ${assetSearchKey({ code: "LTR-1", name: SPANISH_LETTERS, serialNumber: null })}`,
      ])
        assert.ok(keys.includes(expected), `${expected}\n${keys}`);
      // An asset added by an API that does not know the column gets none yet.
      succeeds(sql(insertAsset(40, 1, "OLD-1"), database));
      assert.match(
        succeeds(
          sql(
            `SELECT count(*) FROM "Asset" WHERE "code" = 'OLD-1' AND "searchKey" = ''`,
            database,
          ),
        ),
        /^\s*1\s*$/m,
      );
    });

    await check(
      "Baja migration keeps what exists and makes a baja final",
      () => {
        const database = "fireguard_baja";
        const url = databaseBefore("9e_", database);
        const asset = (n, code, state) =>
          `INSERT INTO "Asset" ("id", "organizationId", "code", "codeKey", "name", "categoryId", "placeId", "state", "qrToken") VALUES ('${uuid(n)}', '${uuid(1)}', '${code}', '${code.toLowerCase()}', '${code}', '${uuid(51)}', '${uuid(61)}', '${state}', '${issueQrToken()}');`;
        succeeds(
          sql(
            `INSERT INTO "Organization" ("id", "name") VALUES ('${uuid(1)}', 'x');
           INSERT INTO "Category" ("id", "organizationId", "group", "name", "nameKey") VALUES ('${uuid(51)}', '${uuid(1)}', 'EppEra', 'x', 'x');
           INSERT INTO "Place" ("id", "organizationId", "name", "nameKey") VALUES ('${uuid(61)}', '${uuid(1)}', 'x', 'x');
           ${asset(10, "IN-USE", "OPERATIVO")}
           ${asset(11, "BY-HAND", "DE_BAJA")}`,
            database,
          ),
        );
        // A DE_BAJA written by hand, with no day nor reason, does not stop it.
        succeeds(prisma(["migrate", "deploy"], url));
        const counted = (where) =>
          succeeds(
            sql(`SELECT count(*) FROM "Asset" WHERE ${where}`, database),
          );
        assert.match(
          counted(
            `"decommissionedOn" IS NULL AND "decommissionReason" IS NULL`,
          ),
          /^\s*2\s*$/m,
        );
        // From now on a row has them or is not DE_BAJA; and the one that is
        // DE_BAJA, however it came to be, no longer changes: whatever the shape
        // of the statement, and even with triggers set aside.
        const inUseBefore = counted(`"brand" IS NULL`);
        for (const [statement, refusal] of [
          [
            `${asset(11, "OVERWRITE", "OPERATIVO").replace(/;$/, "")} ON CONFLICT ("id") DO UPDATE SET "name" = 'x'`,
            /A decommissioned asset cannot be changed/,
          ],
          [
            `MERGE INTO "Asset" a USING (SELECT '${uuid(11)}'::uuid AS id) s ON a.id = s.id WHEN MATCHED THEN UPDATE SET "name" = 'x'`,
            /A decommissioned asset cannot be changed/,
          ],
          [
            `SET session_replication_role = replica; UPDATE "Asset" SET "name" = 'x' WHERE "code" = 'BY-HAND'`,
            /A decommissioned asset cannot be changed/,
          ],
          // One row that is final makes the whole statement fail, which a later
          // bulk update of assets must remember.
          [
            `UPDATE "Asset" SET "brand" = 'z'`,
            /A decommissioned asset cannot be changed/,
          ],
          [
            asset(12, "NEW-BAJA", "DE_BAJA"),
            /Asset_decommissioned_has_reason_check/,
          ],
          [
            `UPDATE "Asset" SET "decommissionReason" = 'x' WHERE "code" = 'IN-USE'`,
            /Asset_decommission_check/,
          ],
          [
            `UPDATE "Asset" SET "name" = 'Other' WHERE "code" = 'BY-HAND'`,
            /A decommissioned asset cannot be changed/,
          ],
          [
            `UPDATE "Asset" SET "state" = 'OPERATIVO' WHERE "code" = 'BY-HAND'`,
            /A decommissioned asset cannot be changed/,
          ],
        ]) {
          const result = sql(statement, database);
          assert.notEqual(result.status, 0, `Accepted: ${statement}`);
          assert.match(result.stderr, refusal, statement);
        }
        assert.equal(counted(`"brand" IS NULL`), inUseBefore, "a row changed");
        // The role the API uses may set the two columns, as it may the others.
        assert.match(
          succeeds(
            sql(
              `SELECT has_column_privilege('fireguard_app', '"Asset"', 'decommissionedOn', 'UPDATE') AND has_column_privilege('fireguard_app', '"Asset"', 'decommissionReason', 'UPDATE')`,
              database,
            ),
          ),
          /^\s*t\s*$/m,
        );
      },
    );

    await check("Carts migration keeps what exists and holds the rules", () => {
      const database = "fireguard_carts";
      const url = databaseBefore("9g_", database);
      const asset = (n, code, category, retired = false) =>
        `INSERT INTO "Asset" ("id", "organizationId", "code", "codeKey", "name", "categoryId", "placeId", "state", "qrToken"${retired ? ', "decommissionedOn", "decommissionReason"' : ""}) VALUES ('${uuid(n)}', '${uuid(1)}', '${code}', '${code.toLowerCase()}', '${code}', '${uuid(category)}', '${uuid(61)}', '${retired ? "DE_BAJA" : "OPERATIVO"}', '${issueQrToken()}'${retired ? ", '2026-01-01', 'x'" : ""});`;
      succeeds(
        sql(
          `INSERT INTO "Organization" ("id", "name") VALUES ('${uuid(1)}', 'x');
           INSERT INTO "Category" ("id", "organizationId", "group", "name", "nameKey") VALUES ('${uuid(51)}', '${uuid(1)}', 'MaterialMayor', 'mayor', 'mayor'), ('${uuid(52)}', '${uuid(1)}', 'MaterialMenor', 'menor', 'menor');
           INSERT INTO "Place" ("id", "organizationId", "name", "nameKey") VALUES ('${uuid(61)}', '${uuid(1)}', 'x', 'x');
           ${asset(10, "CART-1", 51)}
           ${asset(11, "HOSE-1", 52)}
           ${asset(12, "OLD-1", 52, true)}`,
          database,
        ),
      );
      const count = (where) =>
        succeeds(sql(`SELECT count(*) FROM "Asset" WHERE ${where}`, database));
      const before = succeeds(
        sql(
          `SELECT md5(string_agg(to_jsonb(t)::text, '|' ORDER BY t."id")) FROM "Asset" t`,
          database,
        ),
      );
      succeeds(prisma(["migrate", "deploy"], url));
      // Every asset that existed is where it was, and inside no cart.
      assert.match(
        count(`"placeId" = '${uuid(61)}' AND "containerId" IS NULL`),
        /^\s*3\s*$/m,
      );
      assert.equal(
        succeeds(
          sql(
            `SELECT md5(string_agg((to_jsonb(t) - 'containerId')::text, '|' ORDER BY t."id")) FROM "Asset" t`,
            database,
          ),
        ),
        before,
        "An asset changed",
      );
      // The rules hold for what was there: the hose goes into the cart and out;
      // what is retired stays as it is; a hose is no cart.
      for (const [statement, refusal] of [
        [
          `UPDATE "Asset" SET "placeId" = NULL, "containerId" = '${uuid(12)}' WHERE "id" = '${uuid(11)}'`,
          /inside a cart that is a live Material Mayor asset/,
        ],
        [
          `UPDATE "Asset" SET "placeId" = NULL, "containerId" = '${uuid(10)}' WHERE "id" = '${uuid(12)}'`,
          /A decommissioned asset cannot be changed/,
        ],
        [
          `UPDATE "Asset" SET "placeId" = NULL, "containerId" = '${uuid(10)}' WHERE "id" = '${uuid(10)}'`,
          /Material Mayor cannot be inside a cart/,
        ],
      ]) {
        const result = sql(statement, database);
        assert.notEqual(result.status, 0, `Accepted: ${statement}`);
        assert.match(result.stderr, refusal, statement);
      }
      succeeds(
        sql(
          `UPDATE "Asset" SET "placeId" = NULL, "containerId" = '${uuid(10)}' WHERE "id" = '${uuid(11)}'`,
          database,
        ),
      );
      assert.match(count(`"containerId" = '${uuid(10)}'`), /^\s*1\s*$/m);
      // With contents, the cart cannot be deleted, nor changed to something else.
      for (const statement of [
        `DELETE FROM "Asset" WHERE "id" = '${uuid(10)}'`,
        `UPDATE "Asset" SET "categoryId" = '${uuid(52)}' WHERE "id" = '${uuid(10)}'`,
        `UPDATE "Category" SET "group" = 'MaterialMenor' WHERE "id" = '${uuid(51)}'`,
      ])
        assert.notEqual(sql(statement, database).status, 0, statement);
    });

    await check(
      "Maintenance migration opens an order for each asset in maintenance",
      () => {
        const database = "fireguard_maintenance";
        const url = databaseBefore("9j_", database);
        const asset = (n, organization, state, columns = "") =>
          `INSERT INTO "Asset" ("id", "organizationId", "code", "codeKey", "name", "categoryId", "placeId", "state", "qrToken"${columns ? ', "decommissionedOn", "decommissionReason", "deletedAt"' : ""}) VALUES ('${uuid(n)}', '${uuid(organization)}', 'A-${n}', 'a-${n}', 'A ${n}', '${uuid(50 + organization)}', '${uuid(60 + organization)}', '${state}', '${issueQrToken()}'${columns});`;
        const retired = `, '2026-01-01', 'x', NULL`;
        const deleted = `, NULL, NULL, now()`;
        succeeds(
          sql(
            `${[1, 2]
              .map(
                (organization) =>
                  `INSERT INTO "Organization" ("id", "name") VALUES ('${uuid(organization)}', 'x');
                   INSERT INTO "Category" ("id", "organizationId", "group", "name", "nameKey") VALUES ('${uuid(50 + organization)}', '${uuid(organization)}', 'EppEra', 'x', 'x');
                   INSERT INTO "Place" ("id", "organizationId", "name", "nameKey") VALUES ('${uuid(60 + organization)}', '${uuid(organization)}', 'x', 'x');`,
              )
              .join("\n")}
             ${asset(10, 1, "OPERATIVO")}
             ${asset(11, 1, "EN_MANTENCION")}
             ${asset(12, 1, "EN_MANTENCION", deleted)}
             ${asset(13, 1, "DE_BAJA", retired)}
             ${asset(14, 2, "EN_MANTENCION")}
             ${asset(15, 2, "OPERATIVO")}`,
            database,
          ),
        );
        const value = (query) =>
          succeeds(
            docker([
              "exec",
              name,
              "psql",
              "-At",
              "-v",
              "ON_ERROR_STOP=1",
              "-U",
              "fireguard_test",
              "-d",
              database,
              "-c",
              query,
            ]),
          ).trim();
        const assets = () =>
          value(
            `SELECT md5(string_agg(to_jsonb(t)::text, '|' ORDER BY t."id")) FROM "Asset" t`,
          );
        const before = assets();
        // One that stops midway leaves nothing behind, so it can be run again
        // once the cause is gone. Here its trigger function already exists.
        succeeds(
          sql(
            `CREATE FUNCTION "reject_closed_work_order_change"() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NEW; END; $$`,
            database,
          ),
        );
        const stopped = prisma(["migrate", "deploy"], url);
        assert.ifError(stopped.error);
        assert.notEqual(stopped.status, 0, "The maintenance migration ran");
        assert.equal(
          value(
            `SELECT count(*) FROM pg_class WHERE relname IN ('WorkOrder', 'MaintenancePlan')`,
          ),
          "0",
          "The stopped migration left its tables",
        );
        assert.equal(
          value(
            `SELECT count(*) FROM pg_type WHERE typname IN ('WorkOrderKind', 'WorkOrderStatus')`,
          ),
          "0",
          "The stopped migration left its types",
        );
        assert.equal(
          assets(),
          before,
          "The stopped migration changed an asset",
        );
        succeeds(
          sql(`DROP FUNCTION "reject_closed_work_order_change"()`, database),
        );
        succeeds(
          prisma(
            ["migrate", "resolve", "--rolled-back", "9j_maintenance"],
            url,
          ),
        );
        succeeds(prisma(["migrate", "deploy"], url));
        assert.equal(assets(), before, "The migration changed an asset");
        // An open corrective order for each asset in maintenance that was not
        // deleted, whoever it belongs to, and for no other.
        assert.equal(
          value(
            `SELECT string_agg(o."assetId" || ' ' || o."organizationId", ',' ORDER BY o."assetId") FROM "WorkOrder" o`,
          ),
          `${uuid(11)} ${uuid(1)},${uuid(14)} ${uuid(2)}`,
        );
        assert.equal(
          value(
            `SELECT count(*) FROM "WorkOrder" WHERE "kind" = 'CORRECTIVA' AND "status" = 'ABIERTA' AND "planId" IS NULL
               AND "reason" = 'Activo en mantención antes de las órdenes de trabajo'
               AND "openedByAccountId" IS NULL AND "closedAt" IS NULL AND "doneOn" IS NULL`,
          ),
          "2",
        );
        // The audit says the same, opened by no account, as the API records it.
        assert.equal(
          value(
            `SELECT count(*) FROM "AuditEvent" e JOIN "WorkOrder" o ON o."id" = e."entityId" AND o."organizationId" = e."organizationId"
             WHERE e."action" = 'work_order.opened' AND e."entityType" = 'WorkOrder' AND e."actorAccountId" IS NULL
               AND e."after" = jsonb_build_object('assetId', o."assetId", 'kind', 'CORRECTIVA', 'planId', NULL, 'assetState', 'EN_MANTENCION')`,
          ),
          "2",
        );
        assert.equal(value(`SELECT count(*) FROM "AuditEvent"`), "2");
        // Applied again on a database that has them, it is not a second set: the
        // migration is recorded, so deploy has nothing to run.
        succeeds(prisma(["migrate", "deploy"], url));
        assert.equal(value(`SELECT count(*) FROM "WorkOrder"`), "2");
      },
    );

    await check("QR migration gives each asset a token of its own", () => {
      const database = "fireguard_qr";
      const url = databaseBefore("9c_", database);
      /** The rows a query answers, one line each. */
      const lines = (query) =>
        succeeds(
          docker([
            "exec",
            name,
            "psql",
            "-At",
            "-v",
            "ON_ERROR_STOP=1",
            "-U",
            "fireguard_test",
            "-d",
            database,
            "-c",
            query,
          ]),
        )
          .trim()
          .split("\n");
      // 250 assets in each of two organizations, every tenth one deleted.
      for (const organization of [1, 2])
        succeeds(
          sql(
            `INSERT INTO "Organization" ("id", "name") VALUES ('${uuid(organization)}', 'x');
             INSERT INTO "Category" ("id", "organizationId", "group", "name", "nameKey") VALUES ('${uuid(50 + organization)}', '${uuid(organization)}', 'EppEra', 'x', 'x');
             INSERT INTO "Place" ("id", "organizationId", "name", "nameKey") VALUES ('${uuid(60 + organization)}', '${uuid(organization)}', 'x', 'x');
             INSERT INTO "Asset" ("id", "organizationId", "code", "codeKey", "name", "categoryId", "placeId", "state", "deletedAt")
             SELECT gen_random_uuid(), '${uuid(organization)}', 'A-' || n, 'a-' || n, 'x', '${uuid(50 + organization)}', '${uuid(60 + organization)}', 'OPERATIVO',
               CASE WHEN n % 10 = 0 THEN now() END
             FROM generate_series(1, 250) n`,
            database,
          ),
        );
      const assets = () =>
        lines(
          // 9d, 9e and 9g, applied on the way, add columns of their own.
          `SELECT md5(string_agg((to_jsonb(t) - 'qrToken' - 'searchKey' - 'decommissionedOn' - 'decommissionReason' - 'containerId')::text, '|' ORDER BY t."id")) FROM "Asset" t`,
        );
      const unchanged = assets();
      // One that stops midway leaves nothing behind, so it can be run again once
      // the cause is gone. Here its last object already exists.
      succeeds(
        sql(
          `CREATE FUNCTION "organization_of_qr_token"(text) RETURNS uuid LANGUAGE sql AS 'SELECT NULL::uuid'`,
          database,
        ),
      );
      const stopped = prisma(["migrate", "deploy"], url);
      assert.ifError(stopped.error);
      assert.notEqual(stopped.status, 0, "The QR migration ran");
      assert.deepEqual(
        lines(
          `SELECT count(*) FROM information_schema.columns WHERE table_name = 'Asset' AND column_name = 'qrToken'`,
        ),
        ["0"],
        "The stopped migration left its column",
      );
      succeeds(sql(`DROP FUNCTION "organization_of_qr_token"(text)`, database));
      succeeds(
        prisma(
          ["migrate", "resolve", "--rolled-back", "9c_asset_qr_token"],
          url,
        ),
      );
      succeeds(prisma(["migrate", "deploy"], url));
      assert.deepEqual(assets(), unchanged, "The migration changed an asset");

      // As the application writes them, and all 128 bits of each at random.
      const tokens = lines('SELECT "qrToken" FROM "Asset"');
      assert.equal(tokens.length, 500);
      assert.equal(new Set(tokens).size, 500);
      const ones = Array(128).fill(0);
      for (const token of tokens) {
        assert.equal(readQrToken(token), token);
        const bytes = Buffer.from(token, "base64url");
        assert.equal(bytes.length, 16);
        for (let bit = 0; bit < 128; bit++)
          ones[bit] += (bytes[bit >> 3] >> (bit & 7)) & 1;
      }
      // About once in 10^17 runs for a fair bit; always for a fixed one.
      ones.forEach((count, bit) =>
        assert.ok(count > 150 && count < 350, `bit ${bit}: ${count}`),
      );

      // No asset without a token, and no token twice, even a deleted one's in
      // another organization.
      for (const [statement, refusal] of [
        [
          `UPDATE "Asset" SET "qrToken" = NULL`,
          /null value in column "qrToken"/,
        ],
        [
          insertAsset(1, 2, "B-1", { qrToken: `'${tokens[0]}'` }),
          /"Asset_qrToken_key"/,
        ],
      ]) {
        const result = sql(statement, database);
        assert.notEqual(result.status, 0, `Accepted: ${statement}`);
        assert.match(result.stderr, refusal);
      }
    });
  },
);
