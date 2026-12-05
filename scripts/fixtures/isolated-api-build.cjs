// Builds the API from a copy of its sources, without database credentials. A
// build regenerates the Prisma client, and done in the real tree it rewrites
// files that other tests are compiling at the same time.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const root = path.resolve(__dirname, "../..");
const api = path.join(root, "apps/api");

/** Returns the directory of the built API, removed when the test `t` ends. */
function buildApiInCopy(t, prefix) {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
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
  // Without the generated client, so that only the build can provide it.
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
  // So that what was built finds its dependencies.
  fs.symlinkSync(
    path.join(api, "node_modules"),
    path.join(output, "node_modules"),
    "dir",
  );
  return output;
}

module.exports = { buildApiInCopy };
