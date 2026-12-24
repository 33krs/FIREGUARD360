const test = require("node:test");
const assert = require("node:assert/strict");
const { load, plain } = require("../scripts/fixtures/inventory-load.cjs");

const schedule = load("modules/alertas/dominio/schedule.ts");
const { runDueOrganizations } = load("modules/alertas/aplicacion/job.ts", {
  "../dominio/schedule": schedule,
});

const BEFORE = () => new Date("2026-12-24T09:59:00Z");
const AFTER = () => new Date("2026-12-24T10:00:00Z");

/** Records what was asked and raised; `failing` organizations throw. */
function harness(organizations, { failing = [], stopAfter = Infinity } = {}) {
  const asked = [];
  const raised = [];
  const reported = [];
  return {
    asked,
    raised,
    reported,
    run: {
      due: async (day) => {
        asked.push(day);
        return organizations;
      },
      raise: async (organizationId, day) => {
        if (failing.includes(organizationId))
          throw new Error(`no ${organizationId}`);
        raised.push([organizationId, day]);
      },
      failed: (organizationId, error) =>
        reported.push([organizationId, error.message]),
      stopping: () => raised.length >= stopAfter,
    },
  };
}

test("S1: nothing is asked before 07:00 in Santiago", async () => {
  const { asked, raised, run } = harness(["a"]);
  assert.equal(await runDueOrganizations(BEFORE, run), false);
  assert.deepEqual(asked, []);
  assert.deepEqual(raised, []);
});

test("S6.2: from 07:00 every organization still due is raised for that day", async () => {
  const { asked, raised, reported, run } = harness(["a", "b"]);
  // False: the loop waits before it asks again.
  assert.equal(await runDueOrganizations(AFTER, run), false);
  assert.deepEqual(asked, ["2026-12-24"]);
  assert.deepEqual(plain(raised), [
    ["a", "2026-12-24"],
    ["b", "2026-12-24"],
  ]);
  assert.deepEqual(reported, []);
});

test("an organization that fails does not hold back the others, and each failure names its organization", async () => {
  const { raised, reported, run } = harness(["a", "b", "c", "d"], {
    failing: ["a", "c"],
  });
  assert.equal(await runDueOrganizations(AFTER, run), false);
  assert.deepEqual(
    raised.map(([organizationId]) => organizationId),
    ["b", "d"],
  );
  assert.deepEqual(plain(reported), [
    ["a", "no a"],
    ["c", "no c"],
  ]);
});

test("a server that is stopping finishes the organization in progress and starts no other", async () => {
  const { raised, run } = harness(["a", "b", "c"], { stopAfter: 1 });
  await runDueOrganizations(AFTER, run);
  assert.deepEqual(
    raised.map(([organizationId]) => organizationId),
    ["a"],
  );
});
