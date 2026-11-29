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
  const isolatedRoot = path.join(scratch, "workspace");
  const isolatedApi = path.join(isolatedRoot, "apps/api");
  const output = path.join(scratch, "build");
  fs.mkdirSync(isolatedApi, { recursive: true });
  for (const name of ["package.json", "pnpm-workspace.yaml", "tsconfig.json"]) {
    fs.copyFileSync(path.join(root, name), path.join(isolatedRoot, name));
  }
  for (const name of ["package.json", "tsconfig.json", "prisma.config.ts"]) {
    fs.copyFileSync(path.join(api, name), path.join(isolatedApi, name));
  }
  fs.cpSync(path.join(api, "prisma"), path.join(isolatedApi, "prisma"), {
    recursive: true,
  });
  fs.cpSync(path.join(api, "src"), path.join(isolatedApi, "src"), {
    recursive: true,
    filter: (source) => source !== path.join(api, "src/generated"),
  });
  fs.symlinkSync(
    path.join(root, "node_modules"),
    path.join(isolatedRoot, "node_modules"),
    "dir",
  );
  fs.symlinkSync(
    path.join(api, "node_modules"),
    path.join(isolatedApi, "node_modules"),
    "dir",
  );
  const env = { ...process.env, CHECKPOINT_DISABLE: "1" };
  delete env.DATABASE_URL;
  const build = spawnSync(
    "corepack",
    ["pnpm", "--filter", "@fireguard/api", "build", "--outDir", output],
    { cwd: isolatedRoot, env, encoding: "utf8", timeout: 60000 },
  );
  assert.ifError(build.error);
  assert.equal(build.status, 0, build.stdout + build.stderr);
  fs.symlinkSync(
    path.join(api, "node_modules"),
    path.join(output, "node_modules"),
    "dir",
  );
  const { createDatabaseClient } = require(
    path.join(output, "common/database.js"),
  );
  assert.throws(() => createDatabaseClient(""), /DATABASE_URL/);
  const client = createDatabaseClient("postgresql://localhost:5432/example");
  await client.$disconnect();
});
