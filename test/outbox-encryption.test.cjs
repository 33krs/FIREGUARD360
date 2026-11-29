const { Buffer } = require("node:buffer");
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");
const vm = require("node:vm");

function load() {
  const source = fs.readFileSync(
    path.join(
      __dirname,
      "../apps/api/src/modules/organizaciones/infraestructura/outbox-encryption.ts",
    ),
    "utf8",
  );
  const code = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS },
  }).outputText;
  const exports = {};
  vm.runInNewContext(code, { exports, require, Buffer });
  return exports;
}

test("outbox encryption protects and authenticates token and invitation binding", () => {
  const { createOutboxCipher } = load();
  const cipher = createOutboxCipher(Buffer.alloc(32, 7).toString("base64"));
  const token = "sensitive-invitation-token";
  const a = cipher.encrypt(token, "invitation-a");
  const b = cipher.encrypt(token, "invitation-a");
  assert.notEqual(a, b);
  assert.equal(a.includes(token), false);
  assert.equal(cipher.decrypt(a, "invitation-a"), token);
  assert.throws(() => cipher.decrypt(a, "invitation-b"));
  const bytes = Buffer.from(a, "base64url");
  bytes[bytes.length - 1] ^= 1;
  assert.throws(() =>
    cipher.decrypt(bytes.toString("base64url"), "invitation-a"),
  );
  assert.throws(() => createOutboxCipher("bad"));
});

test("outbox cipher reads its dedicated secret from the supplied environment", () => {
  const { createConfiguredOutboxCipher } = load();
  const secret = Buffer.alloc(32, 9).toString("base64");
  const cipher = createConfiguredOutboxCipher({
    INVITATION_OUTBOX_ENCRYPTION_KEY: secret,
  });
  const payload = cipher.encrypt("token", "invitation");
  assert.equal(cipher.decrypt(payload, "invitation"), "token");
  assert.throws(() => createConfiguredOutboxCipher({}));
  assert.throws(
    () =>
      createConfiguredOutboxCipher({
        INVITATION_OUTBOX_ENCRYPTION_KEY: "invalid-secret",
      }),
    (error) => !String(error).includes("invalid-secret"),
  );
});
