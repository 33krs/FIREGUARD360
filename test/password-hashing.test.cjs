const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

test("Argon2id passwords use unique salts and a minimum of ten characters by default", async (t) => {
  const root = path.resolve(__dirname, "..");
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "fireguard-password-"));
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
  const { hashPassword, verifyPassword } = require(
    path.join(scratch, "modules/identidad/infraestructura/password.js"),
  );
  await assert.rejects(hashPassword("123456789"));
  await assert.rejects(hashPassword("😀😀😀😀😀😀😀😀😀"));
  await assert.rejects(hashPassword("1234567", 8));
  const invited = await hashPassword("12345678", 8);
  assert.equal(await verifyPassword(invited, "12345678"), true);
  const first = await hashPassword("ten-letters!");
  const second = await hashPassword("ten-letters!");
  assert.match(first, /^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
  assert.notEqual(first, second);
  assert.equal(await verifyPassword(first, "ten-letters!"), true);
  assert.equal(await verifyPassword(first, "wrong-password"), false);
  assert.equal(
    await verifyPassword("not-an-argon2-hash", "ten-letters!"),
    false,
  );
  assert.equal(
    await verifyPassword(
      first.replace("m=19456", "m=999999999"),
      "ten-letters!",
    ),
    false,
  );
  const parts = first.split("$");
  parts[5] = "A".repeat(42) + "/";
  assert.equal(await verifyPassword(parts.join("$"), "ten-letters!"), false);
});
