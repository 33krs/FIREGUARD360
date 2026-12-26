const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { scripts } = require("../package.json");

test("typecheck generates the Prisma client before checking types", () => {
  assert.match(scripts.typecheck, /prisma generate\s*&&\s*tsc --noEmit/);
});

test("typecheck checks the API and the packages, and the web and the app as their own", () => {
  const root = path.resolve(__dirname, "..");
  assert.match(
    scripts.typecheck,
    /&& tsc --noEmit && tsc --noEmit -p apps\/web && tsc --noEmit -p apps\/web\/tsconfig\.node\.json && tsc --noEmit -p apps\/mobile$/,
  );
  const checked = (config) => {
    const result = spawnSync(
      process.execPath,
      [require.resolve("typescript/bin/tsc"), "-p", config, "--listFilesOnly"],
      { cwd: root, encoding: "utf8" },
    );
    assert.equal(result.status, 0, result.stdout + result.stderr);
    return new Set(
      result.stdout.split("\n").map((file) => path.relative(root, file)),
    );
  };
  const server = checked("tsconfig.json");
  for (const file of [
    "apps/api/src/app.ts",
    "apps/api/prisma.config.ts",
    "packages/shared/src/index.ts",
    "scripts/architecture.cjs",
    "test/shared.test.cjs",
  ])
    assert.ok(server.has(file), file);
  // Screens need the browser's settings, which these are not.
  assert.deepEqual(
    [...server].filter((file) => /^apps\/(web|mobile)\/.*\.tsx$/.test(file)),
    [],
  );

  const browser = checked("apps/web/tsconfig.json");
  const sources = fs
    .readdirSync(path.join(root, "apps/web/src"), { recursive: true })
    .filter((file) => /\.tsx?$/.test(file));
  assert.ok(sources.includes("main.tsx"));
  for (const file of sources)
    assert.ok(browser.has(path.join("apps/web/src", file)), file);
  assert.ok(
    checked("apps/web/tsconfig.node.json").has("apps/web/vite.config.ts"),
  );

  const app = checked("apps/mobile/tsconfig.json");
  const screens = fs
    .readdirSync(path.join(root, "apps/mobile/src"), { recursive: true })
    .filter((file) => /\.tsx?$/.test(file));
  assert.ok(screens.includes("app/sign-in.tsx"));
  for (const file of screens)
    assert.ok(app.has(path.join("apps/mobile/src", file)), file);
});
