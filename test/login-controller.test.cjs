const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const ts = require("typescript");
const nest = require("../apps/api/node_modules/@nestjs/common");

function load(file, dependencies, globals = {}) {
  const source = fs.readFileSync(file, "utf8");
  const exports = {};
  vm.runInNewContext(
    ts.transpileModule(source, {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        experimentalDecorators: true,
      },
    }).outputText,
    { exports, require: (name) => dependencies[name], ...globals },
  );
  return exports;
}

test("login controller sets a secure session cookie and keeps credentials out of response", async () => {
  let result = "token";
  let invoked = 0;
  const exports = load(
    "apps/api/src/modules/identidad/http/login-controller.ts",
    {
      "@nestjs/common": nest,
      "@nestjs/throttler": {
        ThrottlerGuard: class {},
        Throttle: () => () => {},
      },
      "./access": { PublicRoute: () => () => {} },
      "../../../common/login-origin": {
        isTrustedLoginOrigin: (origin) => origin === "https://app.example.test",
      },
      "./session-cookie": load(
        "apps/api/src/modules/identidad/http/session-cookie.ts",
        {},
      ),
      "./login-http": {
        loginHttp: async () => {
          invoked++;
          if (result instanceof Error) throw result;
          return result;
        },
      },
    },
    { process: { env: {} } },
  );
  const controller = new exports.LoginController({});
  let cookie;
  const response = {
    cookie: (...args) => {
      cookie = args;
    },
  };
  const body = await controller.login(
    { email: "a@example.test", password: "secret" },
    response,
    "application/json",
    "https://app.example.test",
  );
  assert.equal(cookie[1], "token");
  assert.equal(cookie[2].httpOnly, true);
  assert.equal(cookie[2].secure, true);
  assert.equal(cookie[2].sameSite, "lax");
  assert.equal(cookie[0], "session");
  assert.equal(cookie[2].path, "/");
  assert.equal(cookie[2].maxAge, 90 * 24 * 60 * 60 * 1000);
  assert.equal(JSON.stringify(body).includes("token"), false);
  result = null;
  cookie = undefined;
  await assert.rejects(
    controller.login(
      { email: "a@example.test", password: "wrong" },
      response,
      "application/json",
      "https://app.example.test",
    ),
    (error) => error.getStatus() === 401,
  );
  assert.equal(cookie, undefined);
  result = new nest.HttpException("Too many requests", 429);
  await assert.rejects(
    controller.login(
      { email: "a@example.test", password: "wrong" },
      response,
      "application/json",
      "https://app.example.test",
    ),
    (error) => error.getStatus() === 429,
  );
  assert.equal(cookie, undefined);
  const beforeOrigin = invoked;
  await assert.rejects(
    controller.login(
      { email: "a@example.test", password: "wrong" },
      response,
      "application/json",
      "https://evil.example",
    ),
    (error) => error.getStatus() === 403,
  );
  assert.equal(invoked, beforeOrigin);
  assert.equal(cookie, undefined);
  const beforeInvalid = invoked;
  await assert.rejects(
    controller.login(
      { email: 7, password: "wrong" },
      response,
      "application/json",
      "https://app.example.test",
    ),
    (error) => error.getStatus() === 400,
  );
  assert.equal(invoked, beforeInvalid);
  assert.equal(cookie, undefined);
});

test("the app gets the token in the answer and no cookie, from any origin", async () => {
  let result = "token";
  const exports = load(
    "apps/api/src/modules/identidad/http/login-controller.ts",
    {
      "@nestjs/common": nest,
      "@nestjs/throttler": {
        ThrottlerGuard: class {},
        Throttle: () => () => {},
      },
      "./access": { PublicRoute: () => () => {} },
      "../../../common/login-origin": {
        isTrustedLoginOrigin: () => false,
      },
      "./session-cookie": load(
        "apps/api/src/modules/identidad/http/session-cookie.ts",
        {},
      ),
      "./login-http": { loginHttp: async () => result },
    },
    { process: { env: {} } },
  );
  const controller = new exports.LoginController({});
  const credentials = { email: "a@example.test", password: "secret" };
  const answer = await controller.token(credentials, "application/json");
  assert.deepEqual({ ...answer }, { token: "token" });
  await assert.rejects(
    controller.token(credentials, "text/plain"),
    nest.UnsupportedMediaTypeException,
  );
  await assert.rejects(
    controller.token({ email: "a@example.test" }, "application/json"),
    nest.BadRequestException,
  );
  result = null;
  await assert.rejects(
    controller.token(credentials, "application/json"),
    nest.UnauthorizedException,
  );
});
