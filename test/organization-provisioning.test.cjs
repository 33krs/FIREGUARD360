const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const ts = require("typescript");

function load(modules = {}) {
  const source = fs.readFileSync(
    "apps/api/src/modules/organizaciones/aplicacion/organization-provisioning.ts",
    "utf8",
  );
  const code = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS },
  }).outputText;
  const exports = {};
  vm.runInNewContext(code, {
    exports,
    require: (name) => modules[name] ?? {},
  });
  return exports;
}

test("an organization name is one trimmed line of 1 to 100 characters", () => {
  const { organizationName, ProvisioningRejected } = load();
  assert.equal(organizationName("  Brigada Norte  "), "Brigada Norte");
  // Characters are counted, not the code units some of them take.
  for (const name of ["a", "a".repeat(100), "\u{1F692}".repeat(100)])
    assert.equal(organizationName(name), name);
  for (const name of [
    "",
    "   ",
    "a".repeat(101),
    "two\nlines",
    "carriage\rreturn",
    "a\ttab",
    "line separator",
    "paragraph separator",
    "nul\u0000character",
    "c1\u0085control",
  ])
    assert.throws(
      () => organizationName(name),
      (error) =>
        error instanceof ProvisioningRejected &&
        error.message === "Invalid organization name.",
      JSON.stringify(name),
    );
});

test("only a failure after the change was sent to commit is unconfirmed", async () => {
  const { createOrganization, CommitUnconfirmed } = load({
    "node:crypto": { randomUUID: () => "org-id" },
    "../../auditoria": { recordAudit: async () => {} },
    "../../../common/email": {
      isInvitableEmail: () => true,
      normalizeEmail: (v) => v,
    },
    "./invitation-outbox": { queueLockedInvitation: async () => {} },
  });
  const lost = new Error("connection lost");
  const input = { name: "Brigada", email: "a@example.test" };
  const tx = { organization: { create: async () => {} } };
  // Lost while committing: it may or may not have been saved.
  const committing = {
    $transaction: async (work) => {
      await work(tx);
      throw lost;
    },
  };
  await assert.rejects(
    createOrganization(committing, {}, input),
    (error) =>
      error instanceof CommitUnconfirmed &&
      error.organizationId === "org-id" &&
      error.reason === lost,
  );
  // Failed before that: rolled back for certain.
  const working = {
    $transaction: async (work) =>
      work({
        organization: {
          create: async () => {
            throw lost;
          },
        },
      }),
  };
  await assert.rejects(
    createOrganization(working, {}, input),
    (error) => error === lost,
  );
});

test("an unconfirmed commit reports the ID the change used, on both paths", async () => {
  let next = 0;
  const { createOrganization, inviteFirstAdministrator, CommitUnconfirmed } =
    load({
      "../../../common/clock": { systemClock: () => new Date() },
      "node:crypto": { randomUUID: () => `org-${++next}` },
      "../../auditoria": { recordAudit: async () => {} },
      "../../../common/email": {
        isInvitableEmail: () => true,
        normalizeEmail: (v) => v,
      },
      "./invitation-outbox": { queueLockedInvitation: async () => {} },
    });
  const lost = new Error("connection lost");
  let created;
  const none = async () => null;
  const tx = {
    organization: {
      create: async ({ data }) => {
        created = data.id;
      },
    },
    $queryRaw: async () => [{}],
    user: { findFirst: none },
    invitation: { findFirst: none },
  };
  const db = {
    $transaction: async (work) => {
      await work(tx);
      throw lost;
    },
  };
  const email = "a@example.test";
  await assert.rejects(
    createOrganization(db, {}, { name: "Brigada", email }),
    (error) =>
      error instanceof CommitUnconfirmed &&
      error.organizationId === created &&
      error.reason === lost,
  );
  const organizationId = "00000000-0000-4000-8000-000000000001";
  await assert.rejects(
    inviteFirstAdministrator(db, {}, { organizationId, email }),
    (error) =>
      error instanceof CommitUnconfirmed &&
      error.organizationId === organizationId,
  );
});

test("provisioning decides with the injected clock and hands it on", async () => {
  const handed = [];
  const systemTime = new Date("2026-03-01T00:00:00.000Z");
  const systemClock = () => systemTime;
  const { createOrganization, inviteFirstAdministrator } = load({
    "../../../common/clock": { systemClock },
    "node:crypto": { randomUUID: () => "org-id" },
    "../../auditoria": { recordAudit: async () => {} },
    "../../../common/email": {
      isInvitableEmail: () => true,
      normalizeEmail: (v) => v,
    },
    "./invitation-outbox": {
      queueLockedInvitation: async (_tx, _cipher, _input, clock) =>
        handed.push(clock),
    },
  });
  const at = new Date("2026-01-15T12:00:00.000Z");
  const clock = () => at;
  let pendingSince;
  const tx = {
    organization: { create: async () => {} },
    $queryRaw: async () => [{}],
    user: { findFirst: async () => null },
    invitation: {
      findFirst: async ({ where }) => {
        pendingSince = where.expiresAt.gt;
        return null;
      },
    },
  };
  const db = { $transaction: async (work) => work(tx) };
  const email = "a@example.test";
  await createOrganization(db, {}, { name: "Brigada", email }, clock);
  const organizationId = "00000000-0000-4000-8000-000000000001";
  await inviteFirstAdministrator(db, {}, { organizationId, email }, clock);
  assert.equal(pendingSince, at);
  assert.deepEqual(handed, [clock, clock]);
  // Without one, both use the system clock.
  handed.length = 0;
  await createOrganization(db, {}, { name: "Brigada", email });
  await inviteFirstAdministrator(db, {}, { organizationId, email });
  assert.equal(pendingSince, systemTime);
  assert.deepEqual(handed, [systemClock, systemClock]);
});
