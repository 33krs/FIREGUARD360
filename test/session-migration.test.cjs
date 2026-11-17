const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

test("session persistence migration matches schema and stores only token digests", () => {
  const api = path.resolve(__dirname, "../apps/api");
  const migration = fs.readFileSync(
    path.join(api, "prisma/migrations/6_sessions/migration.sql"),
    "utf8",
  );
  const result = spawnSync(
    process.execPath,
    [
      path.join(api, "node_modules/prisma/build/index.js"),
      "migrate",
      "diff",
      "--from-schema",
      "../../test/fixtures/prisma-before-sessions.prisma",
      "--to-schema",
      "../../test/fixtures/prisma-before-login-attempts.prisma",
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
  assert.match(migration, /"tokenHash" TEXT NOT NULL/);
  assert.match(migration, /UNIQUE INDEX "Session_tokenHash_key"/);
  assert.doesNotMatch(migration, /DROP TABLE|DROP COLUMN/i);
});
