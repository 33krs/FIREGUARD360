// The reminders the phone schedules itself, from what its copy says.
const assert = require("node:assert/strict");
const { test } = require("node:test");
const {
  ORGANIZATION,
  AXE,
  MASK,
  BASE,
  phone,
} = require("../scripts/fixtures/mobile-phone.cjs");
const { load } = require("../scripts/fixtures/inventory-load.cjs");
const { setTimeout } = globalThis;

const plan = () => import("../apps/mobile/src/reminders/plan.ts");
const at = (year, month, date) => new Date(year, month - 1, date, 9);
const NOW = at(2026, 12, 1).getTime();
const asset = (changes) => ({
  id: "a1",
  code: "H-01",
  name: "Hacha",
  state: "OPERATIVO",
  expiryDate: null,
  holder: null,
  ...changes,
});
const loan = (dueOn) => ({
  personId: "ana",
  since: "2026-12-01T12:00:00.000Z",
  dueOn,
});
const told = ({ upcoming }) =>
  upcoming.map(({ at: when, title, body }) => [when, title, body]);

test("an expiry reminds 30, 15 and 7 days before and once it has passed", async () => {
  const { remindersFor } = await plan();
  const reminders = remindersFor([asset({ expiryDate: "2027-03-31" })], NOW);
  assert.deepEqual(told(reminders), [
    [at(2027, 3, 1), "H-01 — Hacha", "Vence el 31-03-2027."],
    [at(2027, 3, 16), "H-01 — Hacha", "Vence el 31-03-2027."],
    [at(2027, 3, 24), "H-01 — Hacha", "Vence el 31-03-2027."],
    [at(2027, 4, 1), "H-01 — Hacha", "Venció el 31-03-2027."],
  ]);
});

test("a loan reminds the day after it was due, as it is then late", async () => {
  const { remindersFor } = await plan();
  const late = remindersFor([asset({ holder: loan("2027-01-10") })], NOW);
  assert.deepEqual(told(late), [
    [at(2027, 1, 11), "H-01 — Hacha", "Debía devolverse el 10-01-2027."],
  ]);
  assert.deepEqual(
    told(remindersFor([asset({ holder: loan(null) })], NOW)),
    [],
  );
});

test("the days are those the server warns on", async () => {
  const { remindersFor } = await plan();
  const { stageFor } = load("modules/alertas/dominio/alerts.ts");
  const day = (date, back = 0) => {
    const found = new Date(date);
    found.setDate(found.getDate() - back);
    return found.toLocaleDateString("sv-SE");
  };
  const due = "2027-03-31";
  const expiring = remindersFor([asset({ expiryDate: due })], NOW);
  for (const { at: when } of expiring.upcoming)
    assert.notEqual(stageFor(due, day(when)), stageFor(due, day(when, 1)));
  const [late] = remindersFor([asset({ holder: loan(due) })], NOW).upcoming;
  assert.equal(stageFor(due, day(late.at)), "VENCIDO");
  assert.notEqual(stageFor(due, day(late.at, 1)), "VENCIDO");
});

test("what has passed is told apart, and what is retired is nothing", async () => {
  const { remindersFor } = await plan();
  const expiring = asset({ expiryDate: "2027-03-31" });
  const { upcoming, passed } = remindersFor(
    [expiring],
    at(2027, 3, 20).getTime(),
  );
  assert.deepEqual(
    upcoming.map((r) => r.at),
    [at(2027, 3, 24), at(2027, 4, 1)],
  );
  assert.deepEqual(passed, [
    "expiry:a1:2027-03-31:30",
    "expiry:a1:2027-03-31:15",
  ]);
  assert.deepEqual(remindersFor([{ ...expiring, state: "DE_BAJA" }], NOW), {
    upcoming: [],
    passed: [],
  });
});

test("only the 64 earliest are kept, as the phone keeps no more", async () => {
  const { remindersFor } = await plan();
  const many = Array.from({ length: 20 }, (_, index) =>
    asset({ id: `a${index}`, expiryDate: `2027-03-${31 - index}` }),
  );
  const reminders = remindersFor(many, NOW).upcoming;
  assert.equal(reminders.length, 64);
  const moments = reminders.map((r) => r.at.getTime());
  assert.deepEqual(
    moments,
    [...moments].sort((a, b) => a - b),
  );
  assert.deepEqual(moments[0], at(2027, 2, 10).getTime());
  assert.equal(new Set(reminders.map((r) => r.id)).size, 64);
});

const settled = () => new Promise((resolve) => setTimeout(resolve, 20));
const ids = (state) => state.reminders.map(({ id }) => id).sort();
const ALL = [
  `expiry:${AXE}:2027-03-31:-1`,
  `expiry:${AXE}:2027-03-31:15`,
  `expiry:${AXE}:2027-03-31:30`,
  `expiry:${AXE}:2027-03-31:7`,
  `loan:${AXE}:2027-01-10`,
];

/** A phone with its copy, where the axe expires and is lent until a day. */
async function copied() {
  const made = await phone();
  const route = `${BASE}/offline/assets`;
  made.state.answers[route] = {
    assets: made.state.answers[route].assets.map((found) =>
      found.id === AXE
        ? {
            ...found,
            expiryDate: "2027-03-31",
            holder: { ...found.holder, dueOn: "2027-01-10" },
          }
        : found,
    ),
  };
  const sessions = await made.open();
  await sessions.takeCopy(ORGANIZATION);
  return { ...made, sessions };
}

test("nothing is scheduled until asked, and turning them off removes it", async () => {
  const { state, sessions } = await copied();
  await settled();
  assert.deepEqual(state.reminders, []);
  assert.equal(await sessions.reminding(ORGANIZATION), "off");

  assert.equal(await sessions.remind(ORGANIZATION, true), "on");
  assert.equal(await sessions.reminding(ORGANIZATION), "on");
  assert.deepEqual(ids(state), ALL);

  assert.equal(await sessions.remind(ORGANIZATION, false), "off");
  assert.equal(await sessions.reminding(ORGANIZATION), "off");
  assert.deepEqual(state.reminders, []);
});

test("where the phone does not allow them, they stay off", async () => {
  const { state, sessions } = await copied();
  state.allows = false;
  assert.equal(await sessions.remind(ORGANIZATION, true), "denied");
  assert.equal(await sessions.reminding(ORGANIZATION), "off");
  assert.deepEqual(state.reminders, []);
});

test("a permission taken away later is told, and they can be turned off", async () => {
  const { state, sessions } = await copied();
  await sessions.remind(ORGANIZATION, true);
  state.allows = false;
  assert.equal(await sessions.reminding(ORGANIZATION), "blocked");
  assert.equal(await sessions.remind(ORGANIZATION, false), "off");
  assert.equal(await sessions.reminding(ORGANIZATION), "off");
});

test("what is recorded without signal, and a new copy, change them", async () => {
  const { state, sessions } = await copied();
  await sessions.remind(ORGANIZATION, true);
  state.down = true;
  const record = (kind, assetId, operationId, body) =>
    sessions.record({
      operationId,
      organizationId: ORGANIZATION,
      assetId,
      kind,
      body: { operationId, kind, ...body },
    });

  await record("return", AXE, "op-r", {});
  await settled();
  assert.deepEqual(ids(state), ALL.slice(0, 4));

  await record("assignment", MASK, "op-a", {
    personId: "ana",
    dueOn: "2027-02-01",
  });
  await settled();
  assert.deepEqual(ids(state), [...ALL.slice(0, 4), `loan:${MASK}:2027-02-01`]);

  state.down = false;
  state.answers[`${BASE}/offline/assets`] = { assets: [] };
  await sessions.sync();
  await sessions.takeCopy(ORGANIZATION);
  await settled();
  assert.deepEqual(state.reminders, []);
});

test("signing out removes them; only the same account gets them back", async () => {
  const { state, sessions } = await copied();
  await sessions.remind(ORGANIZATION, true);
  await sessions.signOut();
  await settled();
  assert.deepEqual(state.reminders, []);

  state.account = "account-2";
  await sessions.signIn("b@example.test", "x");
  await sessions.takeCopy(ORGANIZATION);
  await settled();
  assert.equal(await sessions.reminding(ORGANIZATION), "off");
  assert.deepEqual(state.reminders, []);

  await sessions.signOut();
  state.account = "account-1";
  await sessions.signIn("a@example.test", "x");
  await sessions.takeCopy(ORGANIZATION);
  await settled();
  assert.deepEqual(ids(state), ALL);
});

test("opened without signal they stay; no longer a member, they go", async () => {
  const { state, sessions, open } = await copied();
  await sessions.remind(ORGANIZATION, true);
  state.reminders = [];
  state.down = true;
  await open();
  await settled();
  assert.deepEqual(ids(state), ALL);

  state.down = false;
  state.organizations = [];
  await open();
  await settled();
  assert.deepEqual(state.reminders, []);
});

test("one late to arrive is left to, when the app is opened", async () => {
  const { state, sessions } = await copied();
  await sessions.remind(ORGANIZATION, true);
  const [first] = [...state.reminders].sort((a, b) => a.at - b.at);
  // Android may bring it later than its time.
  state.time = first.at.getTime() + 60_000;
  await sessions.sync();
  await settled();
  assert.deepEqual(ids(state), ALL);
});

test("signing out also removes those that had arrived", async () => {
  const { state, sessions } = await copied();
  await sessions.remind(ORGANIZATION, true);
  state.arrived = ["expiry of yesterday"];
  await sessions.signOut();
  await settled();
  assert.deepEqual(state.arrived, []);
});

test("a removal the phone refused is tried again on coming back", async () => {
  const { state, sessions } = await copied();
  await sessions.remind(ORGANIZATION, true);
  state.stubborn = true;
  await sessions.signOut();
  await settled();
  assert.deepEqual(ids(state), ALL);
  state.stubborn = false;
  await sessions.sync();
  await settled();
  assert.deepEqual(state.reminders, []);
});

test("one the phone refuses does not hold back the rest", async () => {
  const { state, sessions } = await copied();
  state.unschedulable = ALL[0];
  await sessions.remind(ORGANIZATION, true);
  assert.deepEqual(ids(state), ALL.slice(1));
  state.unschedulable = null;
  await sessions.sync();
  await settled();
  assert.deepEqual(ids(state), ALL);
});

test("what one account queued never reminds another", async () => {
  const { state, sessions } = await copied();
  await sessions.remind(ORGANIZATION, true);
  state.down = true;
  await sessions.record({
    operationId: "op-a",
    organizationId: ORGANIZATION,
    assetId: MASK,
    kind: "assignment",
    body: {
      operationId: "op-a",
      kind: "assignment",
      personId: "ana",
      dueOn: "2027-02-01",
    },
  });
  await sessions.signOut();
  state.down = false;
  state.account = "account-2";
  await sessions.signIn("b@example.test", "x");
  await sessions.takeCopy(ORGANIZATION);
  await sessions.remind(ORGANIZATION, true);
  await settled();
  assert.deepEqual(ids(state), ALL);
});

test("a session the server ended removes them", async () => {
  const { state, sessions, open } = await copied();
  await sessions.remind(ORGANIZATION, true);
  state.ended = true;
  await open();
  await settled();
  assert.deepEqual(state.reminders, []);
});

test("a read that says it was returned drops the loan reminder", async () => {
  const { state, sessions } = await copied();
  await sessions.remind(ORGANIZATION, true);
  const movements = `${BASE}/assets/${AXE}/movements`;
  state.answers[movements] = { holder: null, movements: [] };
  await sessions.ask(movements, (body) => body);
  await settled();
  assert.deepEqual(ids(state), ALL.slice(0, 4));
});
