const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const ts = require("typescript");
const vm = require("node:vm");

function load() {
  const source = fs.readFileSync("apps/api/src/invitation-delivery.ts", "utf8");
  const code = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS },
  }).outputText;
  const exports = {};
  vm.runInNewContext(code, { exports, require, Date });
  return exports;
}

const NOW = new Date("2029-01-01T00:00:00Z");

/** One due invitation; every write is recorded. */
function fakeDatabase({ attempts = 0, due = true } = {}) {
  const writes = [];
  const state = { inTransaction: false };
  const row = {
    invitationId: "id",
    encryptedToken: "cipher",
    attempts,
    invitation: {
      emailCanonical: "a@example.test",
      role: "Consulta",
      expiresAt: new Date("2030-01-01"),
      organization: { name: "Brigada" },
    },
  };
  const invitationOutbox = {
    findUniqueOrThrow: async () => row,
    update: async (args) => writes.push(args),
    updateMany: async (args) => writes.push(args),
  };
  const tx = {
    $queryRaw: async () => (due ? [{ invitationId: "id", now: NOW }] : []),
    invitationOutbox,
  };
  const db = {
    invitationOutbox,
    $transaction: async (fn) => {
      state.inTransaction = true;
      try {
        return await fn(tx);
      } finally {
        state.inTransaction = false;
      }
    },
  };
  return { db, state, writes };
}

const cipher = { decrypt: () => "token" };
const buildMessage = ({ email, token }) => ({
  to: email,
  subject: "Invitation",
  text: token,
});
const plain = (value) => JSON.parse(JSON.stringify(value));

test("the claim commits before sending and the delivery is recorded", async () => {
  const { deliverInvitation } = load();
  const { db, state, writes } = fakeDatabase();
  const built = [];
  const sent = await deliverInvitation(
    db,
    cipher,
    {
      send: async () => {
        assert.equal(state.inTransaction, false);
        assert.deepEqual(plain(writes[0].data), plain({ claimedAt: NOW }));
      },
    },
    (invitation) => {
      built.push(invitation);
      return buildMessage(invitation);
    },
    () => assert.fail("no failure expected"),
  );
  assert.equal(sent, true);
  assert.deepEqual(plain(built), [
    {
      email: "a@example.test",
      token: "token",
      role: "Consulta",
      organizationName: "Brigada",
      expiresAt: "2030-01-01T00:00:00.000Z",
    },
  ]);
  assert.deepEqual(
    plain(writes[1].data),
    plain({ attempts: { increment: 1 }, sentAt: NOW, claimedAt: null }),
  );
});

test("a failed send releases only its own claim and waits longer each time", async () => {
  const { deliverInvitation } = load();
  for (const [attempts, wait] of [
    [0, 60_000],
    [2, 4 * 60_000],
    [20, 60 * 60_000],
  ]) {
    const { db, writes } = fakeDatabase({ attempts });
    const failures = [];
    const processed = await deliverInvitation(
      db,
      cipher,
      {
        send: async () => {
          throw Object.assign(Error("secret"), { reason: "EAUTH 535" });
        },
      },
      buildMessage,
      (failure) => failures.push(failure),
    );
    assert.equal(processed, true);
    assert.deepEqual(plain(failures), [
      { invitationId: "id", reason: "EAUTH 535" },
    ]);
    assert.deepEqual(
      plain(writes[1]),
      plain({
        where: { invitationId: "id", claimedAt: NOW, sentAt: null },
        data: {
          claimedAt: null,
          attempts: { increment: 1 },
          nextAttemptAt: new Date(NOW.getTime() + wait),
        },
      }),
    );
  }
});

test("a failure is reported without the error's own text", async () => {
  const { deliverInvitation } = load();
  const fail = () => {
    throw Error("a@example.test token");
  };
  for (const [options, reason] of [
    [{ cipher: { decrypt: fail } }, "the stored token could not be decrypted"],
    [{ send: fail }, "sending failed"],
  ]) {
    const { db } = fakeDatabase();
    const failures = [];
    await deliverInvitation(
      db,
      options.cipher ?? cipher,
      { send: async () => (options.send ?? (() => {}))() },
      buildMessage,
      (failure) => failures.push(failure),
    );
    assert.deepEqual(plain(failures), [{ invitationId: "id", reason }]);
  }
});

test("nothing is written when nothing is due", async () => {
  const { deliverInvitation } = load();
  const { db, writes } = fakeDatabase({ due: false });
  const processed = await deliverInvitation(
    db,
    cipher,
    { send: async () => assert.fail("nothing to send") },
    buildMessage,
    () => assert.fail("no failure expected"),
  );
  assert.equal(processed, false);
  assert.equal(writes.length, 0);
});
