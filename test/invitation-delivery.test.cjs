const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const ts = require("typescript");
const vm = require("node:vm");

function load() {
  const source = fs.readFileSync(
    "apps/api/src/modules/organizaciones/aplicacion/invitation-delivery.ts",
    "utf8",
  );
  const code = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS },
  }).outputText;
  const exports = {};
  // Organization transactions are checked elsewhere; here they record which
  // organization the work ran in.
  const fakeRequire = (name) =>
    name === "../../../common/organization-scope"
      ? {
          enterOrganization: async (tx, organizationId) =>
            tx.enter(organizationId),
          inOrganization: (db, organizationId, work, options) =>
            db.$transaction(async (tx) => {
              tx.enter(organizationId);
              return work(tx);
            }, options),
        }
      : require(name);
  vm.runInNewContext(code, { exports, require: fakeRequire, Date });
  return exports;
}

const NOW = new Date("2029-01-01T00:00:00Z");

/** One due invitation; every transaction records its steps and its writes. */
function fakeDatabase({ attempts = 0, due = true } = {}) {
  const writes = [];
  const state = { inTransaction: false, claims: 0, transactions: [] };
  const row = {
    encryptedToken: "cipher",
    attempts,
    emailCanonical: "a@example.test",
    role: "Consulta",
    expiresAt: new Date("2030-01-01"),
    organizationName: "Brigada",
  };
  const db = {
    $transaction: async (fn, options) => {
      const steps = [];
      state.transactions.push({ isolation: options?.isolationLevel, steps });
      const write = async (args) => {
        steps.push("record");
        writes.push(args);
      };
      const tx = {
        enter: (organizationId) => steps.push(`enter ${organizationId}`),
        $queryRaw: async (strings) => {
          if (!/claim_due_invitation\(\)/.test(strings.join("?"))) {
            steps.push("read");
            return [row];
          }
          steps.push("claim");
          state.claims += 1;
          return due
            ? [{ invitationId: "id", organizationId: "org", claimedAt: NOW }]
            : [];
        },
        invitationOutbox: { update: write, updateMany: write },
      };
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
        assert.equal(state.claims, 1);
        assert.deepEqual(writes, []);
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
    plain(writes[0].data),
    plain({ attempts: { increment: 1 }, sentAt: NOW, claimedAt: null }),
  );
  // The claim and its read are one transaction, and the result another, both
  // read committed and inside the invitation's organization.
  assert.deepEqual(plain(state.transactions), [
    { isolation: "ReadCommitted", steps: ["claim", "enter org", "read"] },
    { isolation: "ReadCommitted", steps: ["enter org", "record"] },
  ]);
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
      plain(writes[0]),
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
