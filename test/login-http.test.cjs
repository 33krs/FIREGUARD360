const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const ts = require("typescript");
const {
  HttpException,
  HttpStatus,
} = require("../apps/api/node_modules/@nestjs/common");

test("HTTP login adapter maps rate limiting to 429 without changing other results", async () => {
  const source = fs.readFileSync(
    "apps/api/src/modules/identidad/http/login-http.ts",
    "utf8",
  );
  const output = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS },
  }).outputText;
  const exports = {};
  let result = "rate_limited";
  vm.runInNewContext(output, {
    exports,
    require: (name) =>
      name === "@nestjs/common"
        ? { HttpException, HttpStatus }
        : { login: async () => result },
  });
  await assert.rejects(
    exports.loginHttp({}, "a@example.test", "pw"),
    (error) => error.getStatus() === 429,
  );
  result = null;
  assert.equal(await exports.loginHttp({}, "a@example.test", "pw"), null);
  result = "session-token";
  assert.equal(
    await exports.loginHttp({}, "a@example.test", "pw"),
    "session-token",
  );
});
