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
      "../../test/fixtures/prisma-credentials.prisma",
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

test("invitation migration is additive and stores only a token digest", () => {
  const api = path.resolve(__dirname, "../apps/api");
  const migration = fs.readFileSync(
    path.join(api, "prisma/migrations/3_invitations/migration.sql"),
    "utf8",
  );
  const result = spawnSync(
    process.execPath,
    [
      path.join(api, "node_modules/prisma/build/index.js"),
      "migrate",
      "diff",
      "--from-schema",
      "../../test/fixtures/prisma-credentials.prisma",
      "--to-schema",
      "../../test/fixtures/prisma-invitations.prisma",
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
  assert.match(migration, /CREATE TABLE "Invitation"/);
  assert.match(migration, /"tokenHash" TEXT NOT NULL/);
  assert.match(migration, /UNIQUE INDEX "Invitation_tokenHash_key"/);
  assert.match(migration, /FOREIGN KEY \("organizationId"\)/);
  assert.doesNotMatch(migration, /DROP TABLE|DROP COLUMN/i);
});

test("outbox migration is additive and stores encrypted delivery payloads", () => {
  const api = path.resolve(__dirname, "../apps/api");
  const migration = fs.readFileSync(
    path.join(api, "prisma/migrations/4_invitation_outbox/migration.sql"),
    "utf8",
  );
  const result = spawnSync(
    process.execPath,
    [
      path.join(api, "node_modules/prisma/build/index.js"),
      "migrate",
      "diff",
      "--from-schema",
      "../../test/fixtures/prisma-invitations.prisma",
      "--to-schema",
      "../../test/fixtures/prisma-before-sessions.prisma",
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
  const claimMigration = fs.readFileSync(
    path.join(api, "prisma/migrations/5_invitation_outbox_claim/migration.sql"),
    "utf8",
  );
  const expected = migration.replace(
    '"sentAt" TIMESTAMP(3),',
    '"sentAt" TIMESTAMP(3),\n    "claimedAt" TIMESTAMP(3),',
  );
  assert.equal(result.stdout.trim(), expected.trim());
  assert.match(claimMigration, /ADD COLUMN "claimedAt" TIMESTAMP\(3\)/);
  assert.doesNotMatch(claimMigration, /DROP TABLE|DROP COLUMN|NOT NULL/i);
  assert.match(migration, /CREATE TABLE "InvitationOutbox"/);
  assert.match(migration, /"encryptedToken" TEXT NOT NULL/);
  assert.doesNotMatch(migration, /DROP TABLE|DROP COLUMN/i);
});
