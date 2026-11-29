const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { URL } = require("node:url");
const ts = require("typescript");

test("login origin accepts only the configured HTTPS origin", () => {
  const source = fs.readFileSync(
    path.join(__dirname, "../apps/api/src/common/login-origin.ts"),
    "utf8",
  );
  const js = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS },
  }).outputText;
  const exports = {};
  vm.runInNewContext(js, {
    exports,
    URL,
    require: () => ({ readPublicUrl: () => "https://app.example.test/base/" }),
  });
  assert.equal(
    exports.isTrustedLoginOrigin("https://app.example.test", {}),
    true,
  );
  for (const origin of [
    undefined,
    "null",
    "https://attacker.example",
    "https://app.example.test.evil",
    "https://app.example.test/",
    "http://app.example.test",
  ]) {
    assert.equal(exports.isTrustedLoginOrigin(origin, {}), false);
  }
});

test("login origin uses real public URL validation and normalizes default HTTPS port", () => {
  const compile = (file) =>
    ts.transpileModule(
      fs.readFileSync(
        path.join(__dirname, `../apps/api/src/${file}.ts`),
        "utf8",
      ),
      { compilerOptions: { module: ts.ModuleKind.CommonJS } },
    ).outputText;
  const publicUrl = {};
  vm.runInNewContext(compile("common/public-url"), { exports: publicUrl, URL });
  const exports = {};
  vm.runInNewContext(compile("common/login-origin"), {
    exports,
    URL,
    require: () => publicUrl,
  });
  assert.equal(
    exports.isTrustedLoginOrigin("https://app.example.test", {
      APP_PUBLIC_URL: "https://app.example.test:443/base",
    }),
    true,
  );
  assert.equal(
    exports.isTrustedLoginOrigin("https://app.example.test:444", {
      APP_PUBLIC_URL: "https://app.example.test/base",
    }),
    false,
  );
  assert.throws(
    () => exports.isTrustedLoginOrigin("https://app.example.test", {}),
    /Invalid APP_PUBLIC_URL/,
  );
  assert.throws(
    () =>
      exports.isTrustedLoginOrigin("https://app.example.test", {
        APP_PUBLIC_URL: "http://app.example.test",
      }),
    /Invalid APP_PUBLIC_URL/,
  );
});
