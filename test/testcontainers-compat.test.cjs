const test = require("node:test");
const assert = require("node:assert/strict");
const { createRequire } = require("node:module");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

test("Testcontainers archiver glob is patched and retains file expansion behavior", (t) => {
  const testcontainers = createRequire(require.resolve("testcontainers"));
  const archiver = createRequire(testcontainers.resolve("archiver"));
  const utils = createRequire(archiver.resolve("archiver-utils"));
  assert.equal(utils("glob/package.json").version, "14.0.6");
  const fixture = fs.mkdtempSync(path.join(os.tmpdir(), "fireguard-glob-"));
  t.after(() => fs.rmSync(fixture, { recursive: true, force: true }));
  fs.mkdirSync(path.join(fixture, "nested"));
  fs.writeFileSync(path.join(fixture, "keep.txt"), "keep");
  fs.writeFileSync(path.join(fixture, "skip.txt"), "skip");
  fs.writeFileSync(path.join(fixture, "nested", "keep.txt"), "nested");
  const file = utils("archiver-utils/file");
  assert.deepEqual(
    file.expand({ cwd: fixture }, ["**/*.txt", "!skip.txt"]).sort(),
    ["keep.txt", "nested/keep.txt"],
  );
});
