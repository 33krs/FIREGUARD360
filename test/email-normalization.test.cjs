const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

test("email identity normalization trims and lowercases without changing dots or plus aliases", (t) => {
  const root = path.resolve(__dirname, "..");
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "fireguard-email-"));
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
  const { normalizeEmail } = require(path.join(scratch, "common/email.js"));

  assert.equal(
    normalizeEmail(" \tUser.Name+Tag@EXAMPLE.COM\n"),
    "user.name+tag@example.com",
  );
  assert.equal(
    normalizeEmail("user.name+tag@example.com"),
    "user.name+tag@example.com",
  );
  assert.notEqual(
    normalizeEmail("user.name@example.com"),
    normalizeEmail("username@example.com"),
  );
  assert.notEqual(
    normalizeEmail("user+tag@example.com"),
    normalizeEmail("user@example.com"),
  );
  assert.equal(
    normalizeEmail("\u00a0ÜSER@EXAMPLE.COM\u00a0"),
    "üser@example.com",
  );
});
