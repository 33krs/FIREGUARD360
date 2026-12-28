// A phone and the server it asks, for the tests of the app's copy and queue.
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { after } = require("node:test");
const { DatabaseSync } = require("node:sqlite");
const { Response } = globalThis;

const mobile = "../../apps/mobile/src";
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

/** One warning, as the alerts route answers it. */
const warning = (kind, stage, asset, referenceOn, planName = null) => ({
  kind,
  stage,
  assetId: asset.id,
  assetCode: asset.code,
  assetName: asset.name,
  subjectId: `${kind}-of-${asset.id}`,
  referenceOn,
  planName,
});
// As the server lists them: from the earliest day.
const ALERTS = [
  warning("PRESTAMO", "VENCIDO", axe, "2026-04-01"),
  warning("MANTENCION", "DIAS_7", mask, "2026-12-30", "Prueba hidrostática"),
];

/** What the server answers for a change it takes. */
function accepted(path, sent) {
  if (path.endsWith("/maintenance/inspections"))
    return [
      201,
      {
        inspection: {
          id: `made-${sent.operationId}`,
          assetId: sent.assetId,
          assetCode: "M-01",
          assetName: "Máscara",
          outcome: "APROBADA",
          results: [],
          correctiveOrderId: null,
          signature: {
            role: "Operador",
            signedAt: "2026-12-27T13:00:00.000Z",
            name: null,
          },
        },
      },
    ];
  return [
    201,
    {
      movement: {
        id: `made-${sent.operationId}`,
        assetId: path.split("/")[4],
        kind: sent.kind,
        personId: sent.personId ?? null,
        from: null,
        to: null,
        dueOn: sent.dueOn ?? null,
        note: null,
        recordedAt: "2026-12-27T13:00:00.000Z",
      },
    },
  ];
}

/** A server that can stop answering, and the phone that asks it. */
function world() {
  const state = {
    down: false,
    broken: false,
    ended: false,
    account: "account-1",
    /** The phone's notifications: whether they may be, and what is scheduled. */
    allows: true,
    reminders: [],
    arrived: [],
    time: START,
    token: "app.t",
    asked: [],
    /** What was posted, once the server could be reached. */
    posts: [],
    /** How a change is answered: the status and the body. */
    reply: (path, sent) => accepted(path, sent),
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
      [`${BASE}/alerts`]: { alerts: ALERTS },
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
  const fetcher = async (url, init = {}) => {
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
    if (init.method === "POST") {
      const sent = JSON.parse(init.body);
      const account = state.account;
      state.posts.push({ path, body: sent, account });
      return json(...state.reply(path, sent));
    }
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
  // As the phone keeps them: one waiting by identifier, until it arrives.
  const without = (gone) => state.reminders.filter(({ id }) => id !== gone);
  const notifier = {
    allow: async () => state.allows,
    allowed: async () => state.allows,
    waiting: async () => state.reminders.map(({ id }) => id),
    schedule: async (reminder) => {
      if (state.unschedulable === reminder.id) throw new Error("Refused");
      state.reminders = [...without(reminder.id), reminder];
    },
    cancel: async (id) => {
      state.reminders = without(id);
    },
    clear: async () => {
      if (state.stubborn) throw new Error("Refused");
      state.reminders = [];
      state.arrived = [];
    },
  };
  const open = async () => {
    const sessions = createSessionController(
      createClient("http://server.test", { fetcher }),
      store,
      { copy, now, notifier },
    );
    await sessions.open();
    return sessions;
  };
  return { state, copy, open, file: db.file };
}

module.exports = {
  client,
  session,
  copies,
  sheet,
  field,
  label,
  ORGANIZATION,
  AXE,
  CART,
  MASK,
  TOKEN,
  BASE,
  START,
  answerFor,
  json,
  database,
  record,
  HELD,
  axe,
  cart,
  mask,
  person,
  checklist,
  warning,
  world,
  phone,
};
