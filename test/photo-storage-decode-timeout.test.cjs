// A conversion that sharp's time limit cuts is the server's fault, also when two
// are cut at once: libvips has one error buffer for the process, so one of the
// two can be left with "Unknown error" instead of the word "timeout".
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createRequire } = require("node:module");
const { spawnSync } = require("node:child_process");

const root = path.resolve(__dirname, "..");
const sharp = createRequire(path.join(root, "apps/api/package.json"))("sharp");

test("conversions cut by the time limit two at a time are none reported as a broken file", async (t) => {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "fireguard-timeout-"));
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
  // A sound file that takes more than a second to convert.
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
  // The limit is shortened in the child only, to one second.
  const child = spawnSync(
    process.execPath,
    [
      "-e",
      `const module_ = require(${JSON.stringify(cleaner)});
       module_.DECODE_SECONDS = 1;
       const cleaner = module_.createSharpImageCleaner();
       const photo = require("node:fs").readFileSync(0);
       const one = () => cleaner.clean(photo).then(() => "ok", (e) => e.name);
       (async () => {
         const results = [];
         for (let i = 0; i < 4; i++) results.push(...(await Promise.all([one(), one()])));
         console.log(JSON.stringify(results));
       })();`,
    ],
    { input: photo, encoding: "utf8", timeout: 90_000 },
  );
  assert.equal(child.status, 0, child.stderr);
  const failed = JSON.parse(child.stdout).filter((result) => result !== "ok");
  if (!failed.length) return t.skip("this machine converts within the limit");
  assert.deepEqual([...new Set(failed)], ["ImageProcessingFailed"]);
});
