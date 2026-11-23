const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const ts = require("typescript");
const nest = require("../apps/api/node_modules/@nestjs/common");

test("acceptance uses guard identity and rejects untrusted origin", async () => {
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
  const controller = new exports.InvitationAcceptanceController({});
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
  failure = new Rejected();
  await assert.rejects(
    controller.accept(
      { token: "bad" },
      { [session]: "real-account" },
      "application/json",
      "https://app.example.test",
    ),
    (e) => e.getStatus() === 400,
  );
  failure = new Error("database unavailable");
  await assert.rejects(
    controller.accept(
      { token: "secret" },
      { [session]: "real-account" },
      "application/json",
      "https://app.example.test",
    ),
    (e) => e === failure,
  );
  assert.equal(calls.length, 1);
});
