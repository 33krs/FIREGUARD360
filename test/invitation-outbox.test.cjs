const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const ts = require("typescript");

test("issuance persists digest and encrypted delivery atomically, rejecting active duplicates", async () => {
  const source = fs.readFileSync(
    path.join(
      __dirname,
      "../apps/api/src/modules/organizaciones/aplicacion/invitation-outbox.ts",
    ),
    "utf8",
  );
  const code = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS },
  }).outputText;
  const exports = {};
  const events = [];
  let administrator = true;
  const issuedAt = [];
  const systemTime = new Date("2026-03-01T00:00:00.000Z");
  const activeSince = [];
  const fakeRequire = (name) =>
    ({
      "../../../common/clock": { systemClock: () => systemTime },
      "./administrator": {
        assertStillAdministrator: async () => {
          if (!administrator) throw new Error("Not an administrator");
        },
      },
      "../../auditoria": {
        recordAudit: async (_tx, entry) => events.push(entry),
      },
      "node:crypto": { randomUUID: () => "invite-id" },
      "../../../common/email": {
        normalizeEmail: (v) => v.trim().toLowerCase(),
      },
      "../../../common/organization-scope": {
        inOrganization: (db, _organizationId, work) => db.$transaction(work),
      },
      "../dominio/invitation-token": {
        issueInvitationToken: (now) => {
          issuedAt.push(now);
          return {
            token: "secret",
            tokenHash: "digest",
            expiresAt: new Date("2030-01-02"),
          };
        },
      },
    })[name];
  vm.runInNewContext(code, { exports, require: fakeRequire, Date });
  const records = [];
  const deliveries = [];
  let active = false;
  let member = false;
  let queued = 0;
  const tx = {
    $queryRaw: async (strings) =>
      strings.join("?").includes('"AuditEvent"')
        ? [{ queued }]
        : [{ id: "org" }],
    account: { findUnique: async () => ({ id: "account" }) },
    user: { findFirst: async () => (member ? { id: "member" } : null) },
    invitationOutbox: {
      create: async (v) => {
        deliveries.push(v.data);
      },
    },
    invitation: {
      findFirst: async ({ where }) => {
        activeSince.push(where.expiresAt.gt);
        return active ? { id: "existing" } : null;
      },
      create: async (v) => {
        records.push(v.data);
      },
    },
  };
  const db = { $transaction: async (fn) => fn(tx) };
  const cipher = { encrypt: (token, id) => `encrypted:${id}:${token.length}` };
  await exports.queueInvitation(db, cipher, {
    organizationId: "org",
    email: " A@EXAMPLE.TEST ",
    role: "Consulta",
    invitedByAccountId: "inviter",
  });
  assert.deepEqual(JSON.parse(JSON.stringify(events)), [
    {
      organizationId: "org",
      actorAccountId: "inviter",
      action: "invitation.issued",
      entityId: "invite-id",
      after: { role: "Consulta", expiresAt: "2030-01-02T00:00:00.000Z" },
    },
  ]);
  assert.equal(issuedAt[0], systemTime);
  assert.equal(activeSince[0], systemTime);
  assert.equal(records.length, 1);
  assert.equal(records[0].emailCanonical, "a@example.test");
  assert.equal(records[0].tokenHash, "digest");
  assert.equal(deliveries.length, 1);
  assert.equal(deliveries[0].invitationId, "invite-id");
  assert.equal(deliveries[0].encryptedToken, "encrypted:invite-id:6");
  assert.equal(
    JSON.stringify([records, deliveries]).includes('"secret"'),
    false,
  );
  // Someone who stopped being an administrator queues nothing.
  administrator = false;
  await assert.rejects(
    exports.queueInvitation(db, cipher, {
      organizationId: "org",
      email: "b@example.test",
      role: "Consulta",
      invitedByAccountId: "inviter",
    }),
    /Not an administrator/,
  );
  assert.equal(records.length, 1);
  assert.equal(events.length, 1);
  administrator = true;
  const again = () =>
    exports.queueInvitation(db, cipher, {
      organizationId: "org",
      email: "a@example.test",
      role: "Consulta",
      invitedByAccountId: "inviter",
    });
  const conflict = (message) => (error) =>
    error instanceof exports.InvitationConflict && error.message === message;
  active = true;
  await assert.rejects(again(), conflict("An invitation is already pending"));
  member = true;
  await assert.rejects(
    again(),
    conflict("That email already belongs to a member"),
  );
  active = false;
  member = false;
  await assert.rejects(
    exports.queueInvitation(db, cipher, {
      organizationId: "org",
      email: "a@example.test",
      role: "Consulta",
    }),
  );
  assert.equal(records.length, 1);
  assert.equal(events.length, 1);

  // The daily limit: the 50th invitation fits, the 51st writes nothing.
  queued = 49;
  await again();
  queued = 50;
  await assert.rejects(
    again(),
    (error) =>
      error instanceof exports.InvitationLimitReached &&
      error.message === "Invitation limit reached",
  );
  // A conflict is still reported as such once the limit is reached.
  member = true;
  await assert.rejects(
    again(),
    conflict("That email already belongs to a member"),
  );
  assert.equal(records.length, 2);
  assert.equal(events.length, 2);

  // An injected clock decides which invitations still count, and a second
  // reading of it, made later, dates the new one.
  member = false;
  queued = 0;
  const reads = [
    new Date("2026-01-15T12:00:00.000Z"),
    new Date("2026-01-15T12:00:01.000Z"),
  ];
  let read = 0;
  await exports.queueInvitation(
    db,
    cipher,
    {
      organizationId: "org",
      email: "a@example.test",
      role: "Consulta",
      invitedByAccountId: "inviter",
    },
    () => reads[read++],
  );
  assert.equal(activeSince.at(-1), reads[0]);
  assert.equal(issuedAt.at(-1), reads[1]);
});
