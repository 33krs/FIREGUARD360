const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const ts = require("typescript");
const { setImmediate: tick } = require("node:timers/promises");

/** Run a source file with only the given modules and globals. */
function load(file, modules, globals = {}) {
  const code = ts.transpileModule(fs.readFileSync(file, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS },
  }).outputText;
  const exports = {};
  vm.runInNewContext(code, {
    exports,
    require: (name) => modules[name] ?? {},
    ...globals,
  });
  return exports;
}

const service = () =>
  load("apps/api/src/modules/organizaciones/aplicacion/account-erasure.ts", {
    "../../../common/email": { normalizeEmail: (value) => value },
    "../../identidad": { forgetLoginAttempts: async () => false },
  });

/** A transaction over one account and one accepted invitation. */
const transaction = (deleteAccount = async () => {}) => ({
  $queryRaw: async (strings) => {
    const statement = strings.join("?");
    if (statement.includes('FROM "Invitation"'))
      return [{ id: "invitation-id", consumedAt: new Date(0) }];
    if (statement.includes('FROM "Account"')) return [{ id: "account-id" }];
    return [{ now: new Date(0) }];
  },
  user: { findFirst: async () => null },
  invitation: { updateMany: async () => {} },
  account: { delete: deleteAccount },
});

test("an erasure that was not confirmed still tells what it erased", async () => {
  const { eraseAccount, ErasureUnconfirmed } = service();
  const lost = new Error("connection lost");
  // Lost while committing: it may or may not have been erased.
  const committing = {
    $transaction: async (work) => {
      await work(transaction());
      throw lost;
    },
  };
  await assert.rejects(eraseAccount(committing, "a@example.test"), (error) => {
    assert.ok(error instanceof ErasureUnconfirmed, String(error));
    assert.equal(error.erased.accountId, "account-id");
    assert.deepEqual([...error.erased.invitationIds], ["invitation-id"]);
    assert.equal(error.reason, lost);
    return true;
  });
  // Failed before that: rolled back for certain.
  const working = {
    $transaction: async (work) =>
      work(
        transaction(async () => {
          throw lost;
        }),
      ),
  };
  await assert.rejects(
    eraseAccount(working, "a@example.test"),
    (error) => error === lost,
  );
});

test("the command shows the identifiers of an unconfirmed erasure", async () => {
  class ErasureUnconfirmed extends Error {
    erased = { accountId: "account-id", invitationIds: ["one", "two"] };
    reason = new Error("connection lost");
  }
  const written = { out: "", err: "" };
  const answers = ["a@example.test", "yes"];
  const process = {
    argv: ["node", "erase-account.js"],
    env: { DATABASE_URL: "postgresql://unused" },
    stdin: { isTTY: true },
    stdout: { isTTY: true, write: (text) => (written.out += text) },
    stderr: { write: (text) => (written.err += text) },
  };
  load(
    "apps/api/src/cli/erase-account.ts",
    {
      "node:readline/promises": {
        createInterface: () => ({
          question: async () => answers.shift(),
          close: () => {},
        }),
      },
      "../common/database": {
        createDatabaseClient: () => ({ $disconnect: async () => {} }),
      },
      "../common/email": { normalizeEmail: (value) => value },
      "../modules/organizaciones": {
        AccountStillBelongs: class extends Error {},
        NothingToErase: class extends Error {},
        ErasureUnconfirmed,
        eraseAccount: async () => {
          throw new ErasureUnconfirmed();
        },
      },
      "./error-kind": { errorKind: () => "Error" },
    },
    { process },
  );
  await tick();
  assert.equal(process.exitCode, 1);
  assert.equal(
    written.err,
    "Could not confirm the erasure (Error). Run the command again to find out, and keep these identifiers: account account-id; invitations one, two.\n",
  );
});
