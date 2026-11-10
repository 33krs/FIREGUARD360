const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

test("initial migration matches the schema diff from an empty model", () => {
  const api = path.resolve(__dirname, "../apps/api");
  const migration = fs.readFileSync(
    path.join(api, "prisma/migrations/0_init/migration.sql"),
    "utf8",
  );
  const result = spawnSync(
    process.execPath,
    [
      path.join(api, "node_modules/prisma/build/index.js"),
      "migrate",
      "diff",
      "--from-empty",
      "--to-schema",
      "../../test/fixtures/prisma-initial.prisma",
      "--script",
    ],
    {
      cwd: api,
      encoding: "utf8",
      timeout: 30000,
      env: {
        ...process.env,
        CHECKPOINT_DISABLE: "1",
        DATABASE_URL: "postgresql://localhost:5432/fireguard_test",
      },
    },
  );
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout.trim(), migration.trim());
  for (const model of ["Organization", "User", "Asset"]) {
    assert.match(migration, new RegExp(`CREATE TABLE "${model}"`));
  }
  assert.match(migration, /FOREIGN KEY \("organizationId"\)/);
  assert.match(migration, /UNIQUE INDEX "Asset_organizationId_code_key"/);
});

test("identity migration preserves legacy users and adds account memberships", () => {
  const api = path.resolve(__dirname, "../apps/api");
  const migration = fs.readFileSync(
    path.join(api, "prisma/migrations/1_identity/migration.sql"),
    "utf8",
  );
  const result = spawnSync(
    process.execPath,
    [
      path.join(api, "node_modules/prisma/build/index.js"),
      "migrate",
      "diff",
      "--from-schema",
      "../../test/fixtures/prisma-initial.prisma",
      "--to-schema",
      "../../test/fixtures/prisma-identity.prisma",
      "--script",
    ],
    {
      cwd: api,
      encoding: "utf8",
      timeout: 30000,
      env: {
        ...process.env,
        CHECKPOINT_DISABLE: "1",
        DATABASE_URL: "postgresql://localhost:5432/fireguard_test",
      },
    },
  );
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout.trim(), migration.trim());
  assert.match(migration, /CREATE TABLE "Account"/);
  assert.match(migration, /ADD COLUMN\s+"accountId" UUID/);
  assert.match(migration, /UNIQUE INDEX "User_organizationId_accountId_key"/);
  assert.doesNotMatch(migration, /DROP TABLE|DROP COLUMN/i);
});

test("credential migration adds nullable password hashes without changing legacy data", () => {
  const api = path.resolve(__dirname, "../apps/api");
  const migration = fs.readFileSync(
    path.join(api, "prisma/migrations/2_credentials/migration.sql"),
    "utf8",
  );
  const result = spawnSync(
    process.execPath,
    [
      path.join(api, "node_modules/prisma/build/index.js"),
      "migrate",
      "diff",
      "--from-schema",
      "../../test/fixtures/prisma-identity.prisma",
      "--to-schema",
      "prisma/schema.prisma",
      "--script",
    ],
    {
      cwd: api,
      encoding: "utf8",
      timeout: 30000,
      env: {
        ...process.env,
        CHECKPOINT_DISABLE: "1",
        DATABASE_URL: "postgresql://localhost:5432/fireguard_test",
      },
    },
  );
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout.trim(), migration.trim());
  assert.match(migration, /ADD COLUMN\s+"passwordHash" TEXT/);
  assert.doesNotMatch(migration, /DROP TABLE|DROP COLUMN|NOT NULL/i);
});
