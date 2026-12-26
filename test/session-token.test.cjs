const { Buffer } = require("node:buffer");
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const ts = require("typescript");
const vm = require("node:vm");
const crypto = require("node:crypto");

function load() {
  const source = fs.readFileSync(
    "apps/api/src/modules/identidad/dominio/session-token.ts",
    "utf8",
  );
  const code = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS },
  }).outputText;
  const exports = {};
  vm.runInNewContext(code, { exports, require, Buffer });
  return exports;
}

test("session tokens are random canonical secrets with domain-separated digests", () => {
  const { issueSessionToken, digestSessionToken } = load();
  const first = issueSessionToken();
  const second = issueSessionToken();
  assert.match(first.token, /^[A-Za-z0-9_-]{43}$/);
  assert.notEqual(first.token, second.token);
  assert.equal(first.tokenHash, digestSessionToken(first.token));
  assert.notEqual(
    first.tokenHash,
    crypto.createHash("sha256").update(first.token).digest("hex"),
  );
  assert.throws(() => digestSessionToken("invalid"));
  assert.throws(() => digestSessionToken("A".repeat(42) + "B"));
  assert.throws(() => digestSessionToken(first.token + "="));
  assert.throws(() => digestSessionToken(first.token + "\n"));
});

test("the app's token is told apart, and stored with what tells it apart", () => {
  const { issueSessionToken, digestSessionToken, isAppToken } = load();
  const app = issueSessionToken(true);
  assert.match(app.token, /^app\.[A-Za-z0-9_-]{43}$/);
  assert.equal(isAppToken(app.token), true);
  assert.equal(app.tokenHash, digestSessionToken(app.token));
  const bare = app.token.slice("app.".length);
  assert.equal(isAppToken(bare), false);
  assert.notEqual(digestSessionToken(bare), app.tokenHash);
  const web = issueSessionToken();
  assert.equal(isAppToken(web.token), false);
  assert.notEqual(digestSessionToken(`app.${web.token}`), web.tokenHash);
  for (const bad of ["app.", "app.app." + bare, "web." + bare])
    assert.throws(() => digestSessionToken(bad));
});
