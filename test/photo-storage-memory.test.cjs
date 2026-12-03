// The memory one decode takes is given back. libvips keeps recent operations in
// a cache, and what a progressive JPEG needs to decode is not counted against
// that cache's memory limit.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createRequire } = require("node:module");
const { spawnSync } = require("node:child_process");

const root = path.resolve(__dirname, "..");
const sharp = createRequire(path.join(root, "apps/api/package.json"))("sharp");

test("eight large photos one after another do not pile up in memory", async (t) => {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "fireguard-memory-"));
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
  // 49,999,041 pixels, within both limits, in well under a megabyte.
  const photo = await sharp({
    create: { width: 7071, height: 7071, channels: 3, background: "#963" },
  })
    .toColourspace("cmyk")
    .jpeg({ progressive: true })
    .toBuffer();
  const cleaner = path.join(
    scratch,
    "modules/inventario/infraestructura/sharp-image-cleaner.js",
  );
  // A process of its own, so only these decodes count. Each upload is its own
  // buffer, as separate requests are.
  const child = spawnSync(
    process.execPath,
    [
      "-e",
      `const cleaner = require(${JSON.stringify(cleaner)}).createSharpImageCleaner();
       const photo = require("node:fs").readFileSync(0);
       (async () => {
         for (let i = 0; i < 8; i++) await cleaner.clean(Buffer.from(photo));
         console.log(process.resourceUsage().maxRSS);
       })();`,
    ],
    { input: photo, encoding: "utf8", timeout: 60_000 },
  );
  assert.equal(child.status, 0, child.stderr);
  // maxRSS is in kilobytes. One decode takes about 500 MB.
  const peak = Math.round(Number(child.stdout) / 1024);
  assert.ok(peak < 1200, `peaked at ${peak} MB after eight decodes`);
});
