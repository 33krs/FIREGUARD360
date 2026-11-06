const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

test("GET /api/v1/salud responds successfully", async (t) => {
  const root = path.resolve(__dirname, "..");
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "fireguard-api-"));
  t.after(() => fs.rmSync(scratch, { recursive: true, force: true }));

  const compile = spawnSync(
    process.execPath,
    [
      require.resolve("typescript/bin/tsc"),
      "-p",
      path.join(root, "apps/api/tsconfig.json"),
      "--outDir",
      scratch,
    ],
    { encoding: "utf8" },
  );
  assert.ifError(compile.error);
  assert.equal(compile.status, 0, compile.stdout + compile.stderr);

  fs.symlinkSync(
    path.join(root, "apps/api/node_modules"),
    path.join(scratch, "node_modules"),
    "dir",
  );
  const { createApp } = require(path.join(scratch, "app.js"));
  const app = await createApp();
  t.after(() => app.close());
  await app.listen(0, "127.0.0.1");
  const address = app.getHttpServer().address();
  const response = await globalThis.fetch(
    `http://127.0.0.1:${address.port}/api/v1/salud`,
  );
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { status: "ok" });
});
