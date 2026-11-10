const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

test("database client requires explicit configuration and disconnects without connecting", async (t) => {
  const root = path.resolve(__dirname, "..");
  const api = path.join(root, "apps/api");
  const scratch = fs.mkdtempSync(
    path.join(os.tmpdir(), "fireguard-db-client-"),
  );
  t.after(() => fs.rmSync(scratch, { recursive: true, force: true }));
  const env = { ...process.env, CHECKPOINT_DISABLE: "1" };
  delete env.DATABASE_URL;
  const build = spawnSync(
    "corepack",
    ["pnpm", "--filter", "@fireguard/api", "build", "--outDir", scratch],
    { cwd: root, env, encoding: "utf8", timeout: 60000 },
  );
  assert.ifError(build.error);
  assert.equal(build.status, 0, build.stdout + build.stderr);
  fs.symlinkSync(
    path.join(api, "node_modules"),
    path.join(scratch, "node_modules"),
    "dir",
  );
  const { createDatabaseClient } = require(path.join(scratch, "database.js"));
  assert.throws(() => createDatabaseClient(""), /DATABASE_URL/);
  const client = createDatabaseClient("postgresql://localhost:5432/example");
  await client.$disconnect();
});
