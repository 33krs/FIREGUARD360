// Reading without signal: the copy the phone app keeps.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { after, test } = require("node:test");
const { DatabaseSync } = require("node:sqlite");
const { Response, setTimeout } = globalThis;

const mobile = "../apps/mobile/src";
const client = () => import(`${mobile}/api/client.ts`);
const session = () => import(`${mobile}/session/session.ts`);
const copies = () => import(`${mobile}/offline/copy.ts`);
const sheet = () => import(`${mobile}/asset/sheet.ts`);
const field = () => import(`${mobile}/asset/field.ts`);
const label = () => import(`${mobile}/asset/label-code.ts`);

const ORGANIZATION = "0190a1b2-0000-4000-8000-000000000001";
const AXE = "0190a1b2-0000-4000-8000-000000000002";
const CART = "0190a1b2-0000-4000-8000-000000000003";
const MASK = "0190a1b2-0000-4000-8000-000000000004";
const TOKEN = "abcdefghijklmnopqrstuQ";
const BASE = `/organizations/${ORGANIZATION}`;
const START = Date.parse("2026-12-27T13:00:00.000Z");

const answerFor = (id) => ({
  account: { id, email: `${id}@example.test` },
  organizations: [
    { id: ORGANIZATION, name: "Primera Compañía", role: "Operador" },
  ],
});
const json = (status, body) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

const folder = fs.mkdtempSync(path.join(os.tmpdir(), "fireguard-copy-"));
after(() => fs.rmSync(folder, { recursive: true, force: true }));
let databases = 0;

/**
 * A database with the part of `expo-sqlite` the copy uses, where a transaction
 * has a connection of its own, as on the phone.
 */
function database() {
  const file = path.join(folder, `${(databases += 1)}.db`);
  const statements = (db) => ({
    runAsync: async (sql, params) => {
      db.prepare(sql).run(...params);
    },
    getFirstAsync: async (sql, params) =>
      db.prepare(sql).get(...params) ?? null,
    getAllAsync: async (sql, params) => db.prepare(sql).all(...params),
  });
  const main = new DatabaseSync(file);
  return {
    file,
    ...statements(main),
    execAsync: async (sql) => main.exec(sql),
    async withExclusiveTransactionAsync(task) {
      const own = new DatabaseSync(file);
      try {
        own.exec("BEGIN");
        await task(statements(own));
        own.exec("COMMIT");
      } finally {
        // Closing without a commit undoes what was written.
        own.close();
      }
    },
  };
}

const record = (id, changes) => ({
  id,
  code: "H-01",
  name: "Hacha",
  categoryId: "tools",
  placeId: "shelf",
  containerId: null,
  state: "OPERATIVO",
  brand: "Stihl",
  model: null,
  serialNumber: null,
  acquisitionDate: "2026-01-15",
  expiryDate: null,
  cost: 45000,
  usefulLifeMonths: 60,
  residualValue: 0,
  qrToken: `${id.slice(-1)}`.padStart(21, "x") + "Q",
  ...changes,
});
const HELD = {
  personId: "ana",
  since: "2026-03-09T15:00:00.000Z",
  dueOn: "2026-04-01",
};
const axe = record(AXE, {
  containerId: CART,
  placeId: null,
  qrToken: TOKEN,
});
const cart = record(CART, {
  code: "B-1",
  name: "Carro 1",
  categoryId: "trucks",
});
const mask = record(MASK, { code: "M-01", name: "Máscara" });
const person = (id, name, active = true) => ({
  id,
  name,
  rut: "11111111-1",
  active,
  userId: null,
});
const checklist = {
  categoryId: "tools",
  version: 2,
  updatedAt: "2026-12-01T10:00:00.000Z",
  items: [{ text: "Sin daños", critical: true }],
};

/** A server that can stop answering, and the phone that asks it. */
function world() {
  const state = {
    down: false,
    broken: false,
    ended: false,
    account: "account-1",
    time: START,
    token: "app.t",
    asked: [],
    /** Runs before an address is answered. */
    before: async () => {},
    answers: {
      [`${BASE}/offline/assets`]: {
        assets: [
          { ...axe, holder: HELD, lastOperationId: "op-1" },
          { ...cart, holder: null, lastOperationId: null },
          { ...mask, holder: null, lastOperationId: null },
        ],
      },
      [`${BASE}/categories`]: {
        categories: [
          { id: "tools", group: "MaterialMenor", name: "Hachas" },
          { id: "trucks", group: "MaterialMayor", name: "Carros" },
        ],
      },
      [`${BASE}/places`]: {
        places: [{ id: "shelf", parentId: null, name: "Estante 3" }],
      },
      [`${BASE}/people`]: {
        people: [person("ana", "Ana Soto"), person("luis", "Luis Paz", false)],
      },
      [`${BASE}/maintenance/checklists/tools`]: { checklist },
      [`${BASE}/maintenance/checklists/trucks`]: { checklist: null },
      [`${BASE}/assets/${AXE}`]: { asset: axe },
      [`${BASE}/assets/${CART}`]: { asset: cart },
      [`${BASE}/assets/${AXE}/movements`]: { holder: HELD, movements: [] },
      [`${BASE}/assets/${AXE}/valuation`]: {
        valuation: { currentValue: 36000 },
      },
      [`/qr/${TOKEN}`]: { organizationId: ORGANIZATION, assetId: AXE },
    },
  };
  const fetcher = async (url) => {
    const path = url.slice("http://server.test/api/v1".length);
    state.asked.push(path);
    await state.before(path);
    if (state.down) throw new TypeError("Network request failed");
    if (state.broken) return json(502, {});
    if (path === "/login/token") return json(200, { token: "app.t" });
    if (state.ended) return json(403, {});
    if (path === "/session") {
      const answer = answerFor(state.account);
      return json(200, {
        ...answer,
        organizations: state.organizations ?? answer.organizations,
      });
    }
    if (path === "/logout") return json(200, {});
    const body = state.answers[path];
    return body === undefined ? json(404, {}) : json(200, body);
  };
  const store = {
    read: async () => {
      if (state.locked) throw new Error("The keychain is locked");
      return state.token;
    },
    save: async (token) => {
      state.token = token;
    },
    clear: async () => {
      state.token = null;
    },
  };
  return { state, fetcher, store };
}

/** A phone, with what it keeps from one opening of the app to the next. */
async function phone() {
  const { createClient } = await client();
  const { createSessionController } = await session();
  const { createCopy } = await copies();
  const { state, fetcher, store } = world();
  const db = database();
  const now = () => state.time;
  const copy = createCopy(async () => db, now);
  const open = async () => {
    const sessions = createSessionController(
      createClient("http://server.test", { fetcher }),
      store,
      { copy, now },
    );
    await sessions.open();
    return sessions;
  };
  return { state, copy, open, file: db.file };
}

const taken = new Date(START).toISOString();
const rows = (read) =>
  Object.fromEntries(read.rows.map(({ label, value }) => [label, value]));

test("without signal the copy answers what was read with it", async () => {
  const { loadSheet } = await sheet();
  const { loadPeople, loadDestinations, loadChecklist } = await field();
  const { openLabel } = await label();
  const { state, open } = await phone();
  const sessions = await open();
  assert.equal(await sessions.takeCopy(ORGANIZATION), taken);
  let reading;
  const read = () => {
    reading = sessions.reading();
    return loadSheet(reading.ask, ORGANIZATION, AXE, "Operador");
  };
  const online = await read();
  assert.equal(reading.from(), null);

  state.down = true;
  const offline = await read();
  // The current value is the one thing the copy does not keep.
  assert.deepEqual(rows(offline), {
    ...rows(online),
    "Valor actual": "No disponible",
  });
  assert.equal(
    rows(offline).Asignación.startsWith("Asignado a Ana Soto"),
    true,
  );
  assert.equal(
    rows(offline).Lugar,
    "Dentro del carro B-1 (Carro 1) · Estante 3",
  );
  assert.deepEqual(offline.actions, online.actions);
  assert.equal(reading.from(), taken);

  assert.deepEqual(await openLabel(sessions.ask, `https://x.test/q/${TOKEN}`), {
    found: { organizationId: ORGANIZATION, assetId: AXE },
  });
  const people = await loadPeople(sessions.ask, ORGANIZATION, AXE);
  assert.deepEqual(
    people.map(({ name }) => name),
    ["Ana Soto"],
  );
  const destinations = await loadDestinations(sessions.ask, ORGANIZATION, AXE);
  assert.deepEqual(
    destinations.carts.map(({ id }) => id),
    [CART],
  );
  assert.equal(destinations.places.length, 1);
  assert.deepEqual(
    await loadChecklist(sessions.ask, ORGANIZATION, MASK),
    checklist,
  );
  assert.equal(await loadChecklist(sessions.ask, ORGANIZATION, CART), null);

  // What the copy has not got is not answered, and nothing is made up.
  const unknown = "0190a1b2-0000-4000-8000-000000000009";
  await assert.rejects(loadSheet(sessions.ask, ORGANIZATION, unknown), {
    status: null,
  });
  const lost = await openLabel(
    sessions.ask,
    `https://x.test/q/${"z".repeat(21)}Q`,
  );
  assert.equal("problem" in lost, true);

  state.down = false;
  state.time += 60_000;
  await read();
  assert.equal(reading.from(), null);

  // A server that answers that it cannot answer is as good as none.
  state.broken = true;
  assert.equal((await read()).name, "Hacha");
  assert.equal(reading.from(), taken);
});

test("a server that did not answer is not waited for again at once", async () => {
  const { loadSheet } = await sheet();
  const { state, open } = await phone();
  const sessions = await open();
  await sessions.takeCopy(ORGANIZATION);
  state.down = true;
  const read = () => loadSheet(sessions.ask, ORGANIZATION, AXE, "Operador");
  await read();

  state.asked.length = 0;
  state.time += 29_000;
  await read();
  assert.deepEqual(state.asked, []);

  state.time += 2_000;
  state.down = false;
  const { rows: online } = await read();
  assert.ok(state.asked.length > 0);
  assert.ok(online.some(({ value }) => value === "$36.000"));
});

test("the copy is replaced whole, or not at all", async () => {
  const { loadSheet } = await sheet();
  const { state, open, copy } = await phone();
  const sessions = await open();
  await sessions.takeCopy(ORGANIZATION);

  state.time += 60_000;
  state.answers[`${BASE}/offline/assets`] = {
    assets: [{ ...axe, name: "Otra", holder: null, lastOperationId: null }],
  };
  delete state.answers[`${BASE}/places`];
  assert.equal(await sessions.takeCopy(ORGANIZATION), taken);
  state.down = true;
  const kept = await loadSheet(sessions.ask, ORGANIZATION, AXE);
  assert.equal(kept.name, "Hacha");
  // Nor without signal.
  assert.equal(await sessions.takeCopy(ORGANIZATION), taken);
  assert.equal(await copy.takenAt("account-1", ORGANIZATION), taken);
});

test("signing out, or the server ending the session, erases the copy", async () => {
  const { state, open, copy } = await phone();
  const sessions = await open();
  await sessions.takeCopy(ORGANIZATION);
  await sessions.signOut();
  assert.equal(await copy.takenAt("account-1", ORGANIZATION), null);
  assert.equal(await copy.keptSession(), null);

  await sessions.signIn("a@example.test", "secret");
  await sessions.takeCopy(ORGANIZATION);
  state.ended = true;
  await assert.rejects(
    sessions.ask("/anything", () => undefined),
    { status: 403 },
  );
  assert.deepEqual(sessions.current(), { status: "signed-out", ended: true });
  assert.equal(await copy.takenAt("account-1", ORGANIZATION), null);
  assert.equal(await copy.keptSession(), null);
});

test("a copy erased while it is being taken stays erased", async () => {
  const { state, open, copy } = await phone();
  const sessions = await open();
  let leave;
  // The last thing asked for, so that everything has arrived when it does.
  state.before = async (path) => {
    if (path === `${BASE}/maintenance/checklists/trucks`) await leave;
  };
  let release;
  leave = new Promise((resolve) => {
    release = resolve;
  });
  const taking = sessions.takeCopy(ORGANIZATION);
  await new Promise((resolve) => setTimeout(resolve, 10));
  await sessions.signOut();
  release();
  await taking;
  assert.equal(await copy.takenAt("account-1", ORGANIZATION), null);
});

test("without signal the app opens with the last session it was told", async () => {
  const { state, open } = await phone();
  state.down = true;
  assert.deepEqual((await open()).current(), { status: "unreachable" });

  state.down = false;
  await open();
  state.down = true;
  assert.deepEqual((await open()).current(), {
    status: "signed-in",
    ...answerFor("account-1"),
  });
});

test("the copy belongs to the account that took it", async () => {
  const { state, open, copy } = await phone();
  const sessions = await open();
  await sessions.takeCopy(ORGANIZATION);
  assert.equal(await copy.takenAt("account-2", ORGANIZATION), null);
  assert.equal(await copy.answer("account-2", `${BASE}/people`), undefined);
  // A session of another account leaves nothing of the one before.
  state.account = "account-2";
  await open();
  assert.equal(await copy.takenAt("account-1", ORGANIZATION), null);
});

test("what was recorded is in the copy without opening anything again", async () => {
  const { state, open, copy } = await phone();
  const sessions = await open();
  await sessions.takeCopy(ORGANIZATION);
  const moves = `${BASE}/assets/${MASK}/movements`;
  state.answers[moves] = { done: true };
  state.time += 60_000;
  await sessions.send(moves, {}, (body) => body);
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(
    await copy.takenAt("account-1", ORGANIZATION),
    new Date(state.time).toISOString(),
  );
});

test("an organization the person left loses its copy", async () => {
  const { state, open, copy } = await phone();
  const sessions = await open();
  await sessions.takeCopy(ORGANIZATION);
  state.organizations = [];
  await open();
  assert.equal(await copy.takenAt("account-1", ORGANIZATION), null);
});

test("a slower, older copy does not replace a newer one", async () => {
  const { state, open, copy } = await phone();
  const sessions = await open();
  let release;
  const held = new Promise((resolve) => {
    release = resolve;
  });
  let first = true;
  state.before = async (path) => {
    if (path === `${BASE}/people` && first) {
      first = false;
      await held;
    }
  };
  const older = sessions.takeCopy(ORGANIZATION);
  await new Promise((resolve) => setTimeout(resolve, 10));
  state.time += 60_000;
  const newer = new Date(state.time).toISOString();
  assert.equal(await sessions.takeCopy(ORGANIZATION), newer);
  state.time += 60_000;
  release();
  await older;
  assert.equal(await copy.takenAt("account-1", ORGANIZATION), newer);
});

test("what is erased is not left in the database file", async () => {
  const { open, file } = await phone();
  const sessions = await open();
  await sessions.takeCopy(ORGANIZATION);
  const kept = () => fs.readFileSync(file, "utf8");
  assert.ok(kept().includes("Ana Soto"));
  await sessions.signOut();
  assert.equal(kept().includes("Ana Soto"), false);
  assert.equal(kept().includes("account-1@example.test"), false);
});

test("a second organization of the account is kept beside the first", async () => {
  const { state, open, copy } = await phone();
  const other = "0190a1b2-0000-4000-8000-0000000000a1";
  state.organizations = [
    ...answerFor("account-1").organizations,
    { id: other, name: "Segunda Compañía", role: "Operador" },
  ];
  for (const [name, body] of Object.entries({
    "offline/assets": { assets: [] },
    categories: { categories: [] },
    places: { places: [] },
    people: { people: [] },
  }))
    state.answers[`/organizations/${other}/${name}`] = body;
  const sessions = await open();
  assert.equal(await sessions.takeCopy(ORGANIZATION), taken);
  assert.equal(await sessions.takeCopy(other), taken);
  assert.equal(await copy.takenAt("account-1", ORGANIZATION), taken);
});

test("a server that has answered since is asked again at once", async () => {
  const { loadSheet } = await sheet();
  const { state, open } = await phone();
  const sessions = await open();
  await sessions.takeCopy(ORGANIZATION);
  state.down = true;
  await loadSheet(sessions.ask, ORGANIZATION, AXE, "Operador");
  state.down = false;
  const moves = `${BASE}/assets/${MASK}/movements`;
  state.answers[moves] = { done: true };
  await sessions.send(moves, {}, (body) => body);
  const reading = sessions.reading();
  await loadSheet(reading.ask, ORGANIZATION, AXE, "Operador");
  assert.equal(reading.from(), null);
});

test("an organization the server no longer gives loses its copy", async () => {
  const { state, open, copy } = await phone();
  const sessions = await open();
  await sessions.takeCopy(ORGANIZATION);
  // Removed from it: the API answers 404 to a non member.
  state.organizations = [];
  delete state.answers[`${BASE}/offline/assets`];
  await sessions.takeCopy(ORGANIZATION);
  assert.equal(await copy.takenAt("account-1", ORGANIZATION), null);
});

test("a copy of an organization left while it was taken is not written", async () => {
  const { state, open, copy } = await phone();
  const sessions = await open();
  let release;
  const held = new Promise((resolve) => {
    release = resolve;
  });
  state.before = async (path) => {
    if (path === `${BASE}/maintenance/checklists/trucks`) await held;
  };
  const taking = sessions.takeCopy(ORGANIZATION);
  await new Promise((resolve) => setTimeout(resolve, 10));
  state.organizations = [];
  await open();
  release();
  await taking;
  state.organizations = undefined;
  await open();
  assert.equal(await copy.takenAt("account-1", ORGANIZATION), null);
});

test("opening without a token leaves no copy", async () => {
  const { state, open, copy } = await phone();
  const sessions = await open();
  await sessions.takeCopy(ORGANIZATION);
  state.token = null;
  assert.equal((await open()).current().status, "signed-out");
  assert.equal(await copy.takenAt("account-1", ORGANIZATION), null);
  assert.equal(await copy.keptSession(), null);
});

test("a refusal that arrives after signing out does not undo signing in", async () => {
  const { state, open } = await phone();
  const sessions = await open();
  const hold = () => {
    let release;
    const held = new Promise((resolve) => {
      release = resolve;
    });
    return { held, release };
  };
  const copying = hold();
  const signing = hold();
  delete state.answers[`${BASE}/offline/assets`];
  state.before = async (path) => {
    if (path === `${BASE}/offline/assets`) await copying.held;
    if (path === "/login/token") await signing.held;
  };
  const taking = sessions.takeCopy(ORGANIZATION);
  await new Promise((resolve) => setTimeout(resolve, 10));
  await sessions.signOut();
  const signed = sessions.signIn("a@example.test", "secret");
  await new Promise((resolve) => setTimeout(resolve, 10));
  copying.release();
  await taking;
  signing.release();
  await signed;
  assert.equal(sessions.current().status, "signed-in");
});

test("any read that finds the person gone drops the copy", async () => {
  const { openLabel } = await label();
  const { state, open, copy } = await phone();
  const sessions = await open();
  await sessions.takeCopy(ORGANIZATION);
  state.organizations = [];
  delete state.answers[`/qr/${TOKEN}`];
  await openLabel(sessions.ask, `https://x.test/q/${TOKEN}`);
  assert.equal(await copy.takenAt("account-1", ORGANIZATION), null);
});

test("a keychain that does not answer does not cost the copy", async () => {
  const { state, open, copy } = await phone();
  const sessions = await open();
  await sessions.takeCopy(ORGANIZATION);
  state.locked = true;
  assert.equal((await open()).current().status, "signed-out");
  assert.equal(await copy.takenAt("account-1", ORGANIZATION), taken);
});

test("the session is asked again once the server answers after opening without it", async () => {
  const { state, open } = await phone();
  await open();
  state.down = true;
  const sessions = await open();
  state.down = false;
  state.organizations = [
    { id: ORGANIZATION, name: "Primera Compañía", role: "Consulta" },
  ];
  await sessions.ask(`${BASE}/places`, (body) => body);
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(sessions.current().organizations[0].role, "Consulta");

  // Once it has been said, it is not asked about at every read.
  state.asked.length = 0;
  await sessions.ask(`${BASE}/places`, (body) => body);
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.deepEqual(state.asked, [`${BASE}/places`]);
});
