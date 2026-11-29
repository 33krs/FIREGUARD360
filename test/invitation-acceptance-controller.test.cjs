const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const ts = require("typescript");
const nest = require("../apps/api/node_modules/@nestjs/common");

const compile = (file) =>
  ts.transpileModule(fs.readFileSync(file, "utf8"), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      experimentalDecorators: true,
    },
  }).outputText;

/** The real request checks, with a simulated trusted origin. */
function loadRequestChecks() {
  const exports = {};
  vm.runInNewContext(compile("apps/api/src/common/json-request.ts"), {
    exports,
    process: { env: {} },
    require: (name) =>
      name === "@nestjs/common"
        ? nest
        : {
            isTrustedLoginOrigin: (origin) =>
              origin === "https://app.example.test",
          },
  });
  return exports;
}

function loadController() {
  const js = compile(
    "apps/api/src/modules/organizaciones/http/invitation-acceptance-controller.ts",
  );
  const exports = {};
  const session = Symbol("session");
  const calls = [];
  class Rejected extends Error {}
  class BadPassword extends Error {}
  let failure;
  vm.runInNewContext(js, {
    exports,
    process: { env: {} },
    require: (name) =>
      name === "@nestjs/common"
        ? nest
        : name === "../../identidad"
          ? {
              SESSION_ACCOUNT: session,
              AuthenticatedRoute: () => () => {},
              PublicRoute: () => () => {},
            }
          : name === "@nestjs/throttler"
            ? { ThrottlerGuard: class {}, Throttle: () => () => {} }
            : name === "../../../common/json-request"
              ? loadRequestChecks()
              : {
                  InvitationRejected: Rejected,
                  PasswordRejected: BadPassword,
                  acceptInvitationAsNewAccount: async (
                    _db,
                    token,
                    password,
                  ) => {
                    if (failure) throw failure;
                    calls.push([token, password]);
                  },
                  acceptInvitation: async (_db, token, id) => {
                    if (failure) throw failure;
                    calls.push([token, id]);
                  },
                },
  });
  return {
    controller: new exports.InvitationAcceptanceController({}),
    session,
    calls,
    Rejected,
    BadPassword,
    failWith: (error) => {
      failure = error;
    },
  };
}

test("acceptance uses guard identity and rejects untrusted origin", async () => {
  const { controller, session, calls, Rejected, failWith } = loadController();
  await controller.accept(
    { token: "secret", accountId: "attacker" },
    { [session]: "real-account" },
    "application/json",
    "https://app.example.test",
  );
  assert.deepEqual(calls, [["secret", "real-account"]]);
  await assert.rejects(
    controller.accept(
      { token: "secret" },
      { [session]: "real-account" },
      "application/json",
      "https://evil.test",
    ),
    (e) => e.getStatus() === 403,
  );
  await assert.rejects(
    controller.accept(
      { token: "secret" },
      {},
      "application/json",
      "https://app.example.test",
    ),
    (e) => e.getStatus() === 403,
  );
  failWith(new Rejected());
  await assert.rejects(
    controller.accept(
      { token: "bad" },
      { [session]: "real-account" },
      "application/json",
      "https://app.example.test",
    ),
    (e) => e.getStatus() === 400,
  );
  const unexpected = new Error("database unavailable");
  failWith(unexpected);
  await assert.rejects(
    controller.accept(
      { token: "secret" },
      { [session]: "real-account" },
      "application/json",
      "https://app.example.test",
    ),
    (e) => e === unexpected,
  );
  assert.equal(calls.length, 1);
});

test("acceptance requires a JSON content type", async () => {
  const { controller, session, calls } = loadController();
  const accept = (contentType) =>
    controller.accept(
      { token: "secret" },
      { [session]: "real-account" },
      contentType,
      "https://app.example.test",
    );
  for (const contentType of ["text/plain", undefined]) {
    await assert.rejects(accept(contentType), (e) => e.getStatus() === 415);
  }
  assert.equal(calls.length, 0);
  await accept("application/json; charset=utf-8");
  assert.deepEqual(calls, [["secret", "real-account"]]);
});

test("acceptance rejects a body without a string token", async () => {
  const { controller, session, calls } = loadController();
  for (const body of [null, "secret", {}, { token: 123 }]) {
    await assert.rejects(
      controller.accept(
        body,
        { [session]: "real-account" },
        "application/json",
        "https://app.example.test",
      ),
      (e) => e.getStatus() === 400,
    );
  }
  assert.equal(calls.length, 0);
});

test("new-account acceptance takes only a token and a password", async () => {
  const { controller, calls, Rejected, BadPassword, failWith } =
    loadController();
  const accept = (
    body = { token: "secret", password: "12345678", email: "attacker" },
    contentType = "application/json",
    origin = "https://app.example.test",
  ) => controller.acceptNew(body, contentType, origin);
  const status = (code, message) => (e) =>
    e.getStatus() === code && (!message || e.message === message);
  await assert.rejects(
    accept(undefined, undefined, "https://evil.test"),
    status(403),
  );
  await assert.rejects(accept(undefined, "text/plain"), status(415));
  for (const body of [
    null,
    {},
    { token: "secret" },
    { password: "12345678" },
    { token: "secret", password: 12345678 },
  ]) {
    await assert.rejects(accept(body), status(400, "Invalid request"));
  }
  assert.equal(calls.length, 0);
  assert.equal((await accept()).accepted, true);
  assert.deepEqual(calls, [["secret", "12345678"]]);
  failWith(new BadPassword("Password must be between 8 and 128 characters"));
  await assert.rejects(
    accept(),
    status(400, "Password must be between 8 and 128 characters"),
  );
  failWith(new Rejected());
  await assert.rejects(accept(), status(400, "Invitation failed"));
  const unexpected = new Error("database unavailable");
  failWith(unexpected);
  await assert.rejects(accept(), (e) => e === unexpected);
});
