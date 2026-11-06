const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

test("architecture command accepts acyclic dependencies and rejects cycles", (t) => {
  const root = path.resolve(__dirname, "..");
  const scratch = fs.mkdtempSync(
    path.join(os.tmpdir(), "fireguard-architecture-"),
  );
  t.after(() => fs.rmSync(scratch, { recursive: true, force: true }));
  fs.mkdirSync(path.join(scratch, "scripts"));
  fs.mkdirSync(path.join(scratch, "apps"));
  for (const file of [
    "package.json",
    ".dependency-cruiser.cjs",
    "scripts/architecture.cjs",
  ]) {
    fs.copyFileSync(path.join(root, file), path.join(scratch, file));
  }
  fs.symlinkSync(
    path.join(root, "node_modules"),
    path.join(scratch, "node_modules"),
    "dir",
  );
  fs.writeFileSync(
    path.join(scratch, "apps", "first.js"),
    'require("./second");\n',
  );
  fs.writeFileSync(
    path.join(scratch, "apps", "second.js"),
    "module.exports = {};\n",
  );

  const run = () =>
    spawnSync(process.execPath, ["scripts/architecture.cjs"], {
      cwd: scratch,
      encoding: "utf8",
    });
  const acyclic = run();
  assert.equal(acyclic.status, 0, acyclic.stderr || acyclic.stdout);

  fs.symlinkSync(
    path.join(root, "apps/api/node_modules"),
    path.join(scratch, "apps/node_modules"),
    "dir",
  );
  fs.writeFileSync(
    path.join(scratch, "apps", "first.js"),
    'require("@nestjs/core");\n',
  );
  const external = run();
  assert.equal(external.status, 0, external.stderr || external.stdout);

  fs.writeFileSync(
    path.join(scratch, "apps", "first.js"),
    'require("./second");\n',
  );
  fs.writeFileSync(
    path.join(scratch, "apps", "second.js"),
    'require("./first");\n',
  );
  const cyclic = run();
  assert.ifError(cyclic.error);
  assert.equal(
    cyclic.signal,
    null,
    `Architecture command terminated by ${cyclic.signal}`,
  );
  assert.notEqual(cyclic.status, 0, cyclic.stdout);
  assert.match(cyclic.stdout + cyclic.stderr, /no-circular/);
});
