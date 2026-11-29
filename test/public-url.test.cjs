const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { URL } = require("node:url");
const ts = require("typescript");

test("public URL rejects unsafe configuration", () => {
  const source = fs.readFileSync(
    path.join(__dirname, "../apps/api/src/common/public-url.ts"),
    "utf8",
  );
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS },
  }).outputText;
  const exports = {};
  vm.runInNewContext(compiled, { exports, URL });
  assert.equal(
    exports.parsePublicUrl("https://example.test/app/"),
    "https://example.test/app/",
  );
  for (const value of [
    undefined,
    "",
    "http://example.test/",
    "https://user:secret@example.test/",
    "https://example.test/?token=x",
    "https://example.test/#x",
    "//example.test/",
  ]) {
    assert.throws(() => exports.parsePublicUrl(value));
  }
});

test("public URL configuration reads APP_PUBLIC_URL from the provided environment", () => {
  const source = fs.readFileSync(
    path.join(__dirname, "../apps/api/src/common/public-url.ts"),
    "utf8",
  );
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS },
  }).outputText;
  const exports = {};
  vm.runInNewContext(compiled, { exports, URL });
  assert.equal(
    exports.readPublicUrl({ APP_PUBLIC_URL: "https://example.test/app" }),
    "https://example.test/app/",
  );
  assert.throws(() => exports.readPublicUrl({}));
});
