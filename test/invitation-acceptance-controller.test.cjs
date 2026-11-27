const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const ts = require("typescript");
const nest = require("../apps/api/node_modules/@nestjs/common");

function loadController() {
  const source = fs.readFileSync(
    "apps/api/src/invitation-acceptance-controller.ts",
    "utf8",
  );
  const js = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      experimentalDecorators: true,
    },
  }).outputText;
  const exports = {};
  const session = Symbol("session");
  const calls = [];
  class Rejected extends Error {}
  let failure;
  vm.runInNewContext(js, {
    exports,
    process: { env: {} },
    require: (name) =>
      name === "@nestjs/common"
        ? nest
        : name === "./access"
          ? { SESSION_ACCOUNT: session, AuthenticatedRoute: () => () => {} }
          : name === "./login-origin"
            ? {
                isTrustedLoginOrigin: (origin) =>
                  origin === "https://app.example.test",
              }
            : {
                InvitationRejected: Rejected,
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
