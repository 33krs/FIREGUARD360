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

test("delivery marks successful delivery and schedules retry after failure", async () => {
  const { deliverInvitation } = load();
  const updates = [];
  const row = {
    invitationId: "id",
    encryptedToken: "cipher",
    attempts: 0,
    invitation: {
      emailCanonical: "a@example.test",
      expiresAt: new Date("2030-01-01"),
      consumedAt: null,
    },
  };
  const tx = {
    $queryRaw: async () => [{ invitationId: "id" }],
    invitationOutbox: {
      findUniqueOrThrow: async () => row,
      update: async (args) => updates.push(args.data),
    },
  };
  const db = {
    invitationOutbox: tx.invitationOutbox,
    $transaction: async (fn) => fn(tx),
  };
  const now = new Date("2029-01-01");
  const cipher = { decrypt: () => "token" };
  const buildMessage = () => ({
    to: "a@example.test",
    subject: "Invitation",
    text: "link",
  });
  await deliverInvitation(
    db,
    cipher,
    { send: async () => {} },
    buildMessage,
    now,
  );
  assert.equal(updates[1].sentAt.getTime(), now.getTime());
  await deliverInvitation(
    db,
    cipher,
    {
      send: async () => {
        throw Error("failed");
      },
    },
    buildMessage,
    now,
  );
  assert.equal(updates[3].attempts.increment, 1);
  assert.ok(updates[3].nextAttemptAt > now);
});

test("reservation commits before SMTP begins", async () => {
  const { deliverInvitation } = load();
  let transactionActive = false;
  let claimPersisted = false;
  const row = {
    invitationId: "id",
    encryptedToken: "cipher",
    attempts: 0,
    invitation: {
      emailCanonical: "a@example.test",
      expiresAt: new Date("2030-01-01"),
      consumedAt: null,
    },
  };
  const update = async ({ data }) => {
    if (data.claimedAt) claimPersisted = true;
  };
  const tx = {
    $queryRaw: async () => [{ invitationId: "id" }],
    invitationOutbox: { findUniqueOrThrow: async () => row, update },
  };
  const db = {
    invitationOutbox: { update },
    $transaction: async (fn) => {
      transactionActive = true;
      try {
        return await fn(tx);
      } finally {
        transactionActive = false;
      }
    },
  };
  await deliverInvitation(
    db,
    { decrypt: () => "token" },
    {
      send: async () => {
        assert.equal(transactionActive, false);
        assert.equal(claimPersisted, true);
      },
    },
    () => ({ to: "a@example.test", subject: "x", text: "x" }),
    new Date("2029-01-01"),
  );
  assert.equal(claimPersisted, true);
});
