const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const ts = require("typescript");

/** A seeding step that writes nothing. */
const seed = async () => {};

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
    createOrganization(committing, {}, input, seed),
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
    createOrganization(working, {}, input, seed),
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
    createOrganization(db, {}, { name: "Brigada", email }, seed),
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
  await createOrganization(db, {}, { name: "Brigada", email }, seed, clock);
  const organizationId = "00000000-0000-4000-8000-000000000001";
  await inviteFirstAdministrator(db, {}, { organizationId, email }, clock);
  assert.equal(pendingSince, at);
  assert.deepEqual(handed, [clock, clock]);
  // Without one, both use the system clock.
  handed.length = 0;
  await createOrganization(db, {}, { name: "Brigada", email }, seed);
  await inviteFirstAdministrator(db, {}, { organizationId, email });
  assert.equal(pendingSince, systemTime);
  assert.deepEqual(handed, [systemClock, systemClock]);
});

test("the caller's seeding step runs inside the creating transaction", async () => {
  const steps = [];
  const { createOrganization, CommitUnconfirmed } = load({
    "../../../common/clock": { systemClock: () => new Date() },
    "node:crypto": { randomUUID: () => "org-id" },
    "../../auditoria": {
      recordAudit: async (_tx, entry) => steps.push(entry.action),
    },
    "../../../common/email": {
      isInvitableEmail: () => true,
      normalizeEmail: (v) => v,
    },
    "./invitation-outbox": {
      queueLockedInvitation: async () => steps.push("invitation"),
    },
  });
  const tx = {
    organization: { create: async () => steps.push("organization") },
  };
  const db = {
    $transaction: async (work) => {
      await work(tx);
      steps.push("commit");
    },
  };
  const input = { name: "Brigada", email: "a@example.test" };
  const seeded = [];
  const id = await createOrganization(db, {}, input, async (...args) => {
    seeded.push(args);
    steps.push("seed");
  });
  assert.equal(id, "org-id");
  assert.equal(seeded.length, 1);
  assert.equal(seeded[0][0], tx, "the same transaction");
  assert.equal(seeded[0][1], "org-id");
  // What it did before is unchanged, in the same order.
  assert.deepEqual(steps, [
    "organization",
    "seed",
    "organization.created",
    "invitation",
    "commit",
  ]);

  // A failed step stops everything before the commit: rolled back for certain.
  steps.length = 0;
  const lost = new Error("no categories");
  await assert.rejects(
    createOrganization(db, {}, input, async () => {
      throw lost;
    }),
    (error) => error === lost && !(error instanceof CommitUnconfirmed),
  );
  assert.deepEqual(steps, ["organization"]);
});
