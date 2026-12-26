const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const { setImmediate: tick } = require("node:timers/promises");
const { Response } = globalThis;

const mobile = "../apps/mobile/src";
const client = () => import(`${mobile}/api/client.ts`);
const session = () => import(`${mobile}/session/session.ts`);
const messages = () => import(`${mobile}/session/messages.ts`);
const label = () => import(`${mobile}/asset/label-code.ts`);
const sheet = () => import(`${mobile}/asset/sheet.ts`);

const TOKEN = "Abcdefghij0123456789_A";
const ORGANIZATION = "0190a1b2-0000-4000-8000-000000000001";
const ASSET = "0190a1b2-0000-4000-8000-000000000002";
const CART = "0190a1b2-0000-4000-8000-000000000003";
const BASE = `/organizations/${ORGANIZATION}`;

test("only the token of a label of ours is taken from what is read", async () => {
  const { labelToken } = await label();
  for (const code of [
    `https://fireguard.cl/q/${TOKEN}`,
    `https://localhost/q/${TOKEN}`,
    `http://192.168.1.20:5173/q/${TOKEN}`,
    `HTTPS://FIREGUARD.CL/q/${TOKEN}`,
    `https://fireguard.cl/bomberos/q/${TOKEN}`,
  ])
    assert.equal(labelToken(code), TOKEN, code);
  for (const code of [
    "",
    TOKEN,
    `/q/${TOKEN}`,
    `ftp://fireguard.cl/q/${TOKEN}`,
    `https://fireguard.cl/q/${TOKEN.slice(1)}`,
    `https://fireguard.cl/q/${TOKEN}x`,
    `https://fireguard.cl/q/${TOKEN}/borrar`,
    `https://fireguard.cl/qr/${TOKEN}`,
    `https://fireguard.cl/?to=/q/${TOKEN}`,
    `https://fireguard.cl/q/${TOKEN}?x=1`,
    "WIFI:S:cuartel;T:WPA;P:secreto;;",
  ])
    assert.equal(labelToken(code), null, code);
});

test("a code leads where the API says, or says why not", async () => {
  const { openLabel } = await label();
  const { ApiError } = await client();
  const found = { organizationId: ORGANIZATION, assetId: ASSET };
  const known = asking({ [`/qr/${TOKEN}`]: found });
  assert.deepEqual(await openLabel(known.ask, `https://a.cl/q/${TOKEN}`), {
    found,
  });

  const other = asking({});
  assert.deepEqual(await openLabel(other.ask, "https://example.com"), {
    problem: "Este código no es una etiqueta de FIREGUARD 360.",
  });
  assert.deepEqual(other.asked, []);

  const unknown = asking({ [`/qr/${TOKEN}`]: new ApiError(404) });
  assert.deepEqual(await openLabel(unknown.ask, `https://a.cl/q/${TOKEN}`), {
    problem: "No se encontró ningún activo con este código QR.",
  });
});

test("a label of another host is asked to our own server only", async () => {
  const { openLabel } = await label();
  const { ask, asked } = asking({});
  await openLabel(ask, `https://otro.example/q/${TOKEN}`);
  assert.deepEqual(asked, [`/qr/${TOKEN}`]);
});

const ANSWER = {
  account: { id: "account-1", email: "ana@example.test" },
  organizations: [
    { id: ORGANIZATION, name: "Primera Compañía", role: "Consulta" },
  ],
};
const json = (status, body) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

function storeHolding(token) {
  const store = {
    token,
    read: async () => store.token,
    save: async (next) => void (store.token = next),
    clear: async () => void (store.token = null),
  };
  return store;
}

/** A signed-in controller whose next answers are these. */
async function signedIn(...answers) {
  const { createClient } = await client();
  const { createSessionController } = await session();
  const sent = [];
  const queue = [json(200, ANSWER), ...answers];
  const api = createClient("http://server.test", {
    fetcher: async (url, init) => {
      sent.push({ url, init });
      return queue.shift();
    },
  });
  const sessions = createSessionController(api, storeHolding("app.t"));
  await sessions.open();
  return { sessions, sent };
}

const readName = (body) =>
  typeof body?.name === "string" ? body.name : undefined;

test("what is asked goes with the token and is checked", async () => {
  const { sessions, sent } = await signedIn(
    json(200, { name: "Hacha" }),
    json(200, { nom: "Hacha" }),
    json(404, {}),
  );
  assert.equal(await sessions.ask("/thing", readName), "Hacha");
  assert.equal(sent[1].url, "http://server.test/api/v1/thing");
  assert.equal(sent[1].init.headers.authorization, "Bearer app.t");
  assert.equal(sent[1].init.method, undefined);
  await assert.rejects(sessions.ask("/thing", readName), { status: 200 });
  await assert.rejects(sessions.ask("/thing", readName), { status: 404 });
  assert.equal(sessions.current().status, "signed-in");
});

test("a refused question shows that the session ended", async () => {
  const over = await signedIn(json(403, {}), json(403, {}));
  await assert.rejects(over.sessions.ask("/thing", readName), { status: 403 });
  assert.deepEqual(over.sessions.current(), {
    status: "signed-out",
    ended: true,
  });

  // Refused for something else: the session is still there.
  const kept = await signedIn(json(403, {}), json(200, ANSWER));
  await assert.rejects(kept.sessions.ask("/thing", readName), { status: 403 });
  assert.equal(kept.sessions.current().status, "signed-in");
});

test("questions refused one after another still say the session ended", async () => {
  const { createClient } = await client();
  const { createSessionController } = await session();
  let over = false;
  let checks = 0;
  const held = [];
  const api = createClient("http://server.test", {
    fetcher: async (url) => {
      if (url.endsWith("/session"))
        return over ? (checks++, json(403, {})) : json(200, ANSWER);
      return new Promise((resolve) => held.push(() => resolve(json(403, {}))));
    },
  });
  // The phone takes its time to finish forgetting the token.
  const store = storeHolding("app.t");
  let forgotten;
  store.clear = async () => {
    store.token = null;
    await new Promise((resolve) => (forgotten = resolve));
  };
  const sessions = createSessionController(api, store);
  await sessions.open();
  over = true;
  const asked = ["/a", "/b", "/c"].map((address) =>
    assert.rejects(sessions.ask(address, readName), { status: 403 }),
  );
  await tick();

  held[0]();
  await tick();
  // While it is being forgotten, and after.
  held[1]();
  await tick();
  forgotten();
  await asked[0];
  await asked[1];
  held[2]();
  await asked[2];

  assert.deepEqual(sessions.current(), { status: "signed-out", ended: true });
  assert.equal(checks, 1);
});

test("a late check of an ended session keeps the next sign-in's token", async () => {
  const { createClient } = await client();
  const { createSessionController } = await session();
  let over = false;
  let answerOld;
  const api = createClient("http://server.test", {
    fetcher: async (url, init) => {
      if (url.endsWith("/login/token")) return json(200, { token: "app.new" });
      if (url.endsWith("/logout")) return json(200, {});
      if (!url.endsWith("/session")) return json(403, {});
      if (over && init.headers.authorization === "Bearer app.old")
        return new Promise((resolve) => {
          answerOld = () => resolve(json(403, {}));
        });
      return json(200, ANSWER);
    },
  });
  const store = storeHolding("app.old");
  const sessions = createSessionController(api, store);
  await sessions.open();
  over = true;
  const asked = assert.rejects(sessions.ask("/thing", readName), {
    status: 403,
  });
  await tick();
  await sessions.signOut();
  await sessions.signIn("ana@example.test", "secret");
  answerOld();
  await asked;
  assert.equal(store.token, "app.new");
  assert.equal(sessions.current().status, "signed-in");
});

const asset = (changes) => ({
  id: ASSET,
  code: "H-01",
  name: "Hacha",
  categoryId: "category-1",
  placeId: "shelf",
  containerId: null,
  state: "OPERATIVO",
  brand: "Acme",
  model: null,
  serialNumber: "123",
  acquisitionDate: "2025-03-09",
  expiryDate: null,
  cost: 120000,
  usefulLifeMonths: 60,
  residualValue: 0,
  ...changes,
});

const answers = (changes, more = {}) => ({
  [`${BASE}/assets/${ASSET}`]: { asset: asset(changes) },
  [`${BASE}/categories`]: {
    categories: [{ id: "category-1", group: "MaterialMenor", name: "Hachas" }],
  },
  [`${BASE}/places`]: {
    places: [
      { id: "station", parentId: null, name: "Cuartel" },
      { id: "shelf", parentId: "station", name: "Estante 3" },
    ],
  },
  [`${BASE}/assets/${ASSET}/valuation`]: {
    valuation: { currentValue: 84000 },
  },
  [`${BASE}/assets/${ASSET}/movements`]: { holder: null, movements: [] },
  ...more,
});

/** Answers each address as given; what is not given is not found. */
function asking(given) {
  const asked = [];
  const ask = async (address, read) => {
    const { ApiError } = await client();
    asked.push(address);
    const answer = given[address];
    if (answer instanceof Error) throw answer;
    const value = read(answer);
    if (value === undefined) throw new ApiError(404);
    return value;
  };
  return { ask, asked };
}

const rows = (read) =>
  Object.fromEntries(read.rows.map(({ label, value }) => [label, value]));

test("the sheet of an asset reads as on the web", async () => {
  const { loadSheet } = await sheet();
  const read = await loadSheet(asking(answers()).ask, ORGANIZATION, ASSET);
  assert.equal(read.name, "Hacha");
  assert.deepEqual(
    read.rows.map(({ label, value }) => [label, value.replace(/\s/g, " ")]),
    [
      ["Código", "H-01"],
      ["Estado", "Operativo"],
      ["Asignación", "No está asignado a nadie."],
      ["Categoría", "Hachas (Material Menor)"],
      ["Lugar", "Cuartel > Estante 3"],
      ["Marca", "Acme"],
      ["Modelo", "Sin dato"],
      ["Número de serie", "123"],
      ["Fecha de adquisición", "09-03-2025"],
      ["Costo", "$120.000"],
      ["Vida útil", "60 meses"],
      ["Valor residual", "$0"],
      ["Valor actual", "$84.000"],
      ["Fecha de vencimiento", "Sin dato"],
    ],
  );
});

test("what is inside a cart says which and where it is", async () => {
  const { loadSheet } = await sheet();
  const inside = { placeId: null, containerId: CART };
  const cart = asset({
    id: CART,
    code: "B-2",
    name: "Carro bomba",
    placeId: "station",
  });
  const found = answers(inside, {
    [`${BASE}/assets/${CART}`]: { asset: cart },
  });
  assert.equal(
    rows(await loadSheet(asking(found).ask, ORGANIZATION, ASSET)).Lugar,
    "Dentro del carro B-2 (Carro bomba) · Cuartel",
  );
  assert.equal(
    rows(await loadSheet(asking(answers(inside)).ask, ORGANIZATION, ASSET))
      .Lugar,
    "Dentro de un carro",
  );
});

test("a retired asset says when and why, and has no current value", async () => {
  const { loadSheet } = await sheet();
  const { ask, asked } = asking(
    answers({
      state: "DE_BAJA",
      decommissionedOn: "2026-01-31",
      decommissionReason: "Roto",
    }),
  );
  const read = rows(await loadSheet(ask, ORGANIZATION, ASSET));
  assert.equal(read.Estado, "De baja");
  assert.equal(read["Fecha de la baja"], "31-01-2026");
  assert.equal(read["Motivo de la baja"], "Roto");
  assert.equal("Valor actual" in read, false);
  assert.equal(
    asked.some((address) => address.endsWith("/valuation")),
    false,
  );
});

test("a sheet is shown without its value, never without its asset", async () => {
  const { loadSheet } = await sheet();
  const { ApiError } = await client();
  const noValue = answers(
    {},
    { [`${BASE}/assets/${ASSET}/valuation`]: new ApiError(503) },
  );
  assert.equal(
    rows(await loadSheet(asking(noValue).ask, ORGANIZATION, ASSET))[
      "Valor actual"
    ],
    "No disponible",
  );
  const none = answers({}, { [`${BASE}/places`]: new ApiError(null) });
  await assert.rejects(loadSheet(asking(none).ask, ORGANIZATION, ASSET), {
    status: null,
  });
});

test("an address that names no asset asks the server nothing", async () => {
  const { loadSheet } = await sheet();
  for (const [organization, id] of [
    ["../session", ASSET],
    [ORGANIZATION, "../../session"],
    [ORGANIZATION, ""],
    [ORGANIZATION, undefined],
  ]) {
    const { ask, asked } = asking(answers());
    await assert.rejects(loadSheet(ask, organization, id), { status: 404 });
    assert.deepEqual(asked, []);
  }
});

test("a failed reading is worded for what was asked", async () => {
  const { scanProblem, sheetProblem } = await messages();
  const { ApiError } = await client();
  assert.equal(
    scanProblem(new ApiError(404)),
    "No se encontró ningún activo con este código QR.",
  );
  assert.equal(sheetProblem(new ApiError(404)), "No se encontró el activo.");
  for (const problem of [scanProblem, sheetProblem]) {
    assert.equal(
      problem(new ApiError(null)),
      "No se pudo conectar con el servidor. Revise su conexión e inténtelo de nuevo.",
    );
    assert.equal(
      problem(new ApiError(503)),
      "El servidor tuvo un problema. Inténtelo de nuevo en unos minutos.",
    );
  }
});

test("the app asks for the camera and never for the microphone", () => {
  const { expo } = require("../apps/mobile/app.json");
  const [, camera] = expo.plugins.find(
    (plugin) => Array.isArray(plugin) && plugin[0] === "expo-camera",
  );
  assert.equal(camera.microphonePermission, false);
  assert.equal(camera.recordAudioAndroid, false);
});

test("every screen is behind the guard of the session", () => {
  const screens = path.join(__dirname, "../apps/mobile/src/app");
  const routes = fs
    .readdirSync(screens, { recursive: true })
    .filter((file) => file.endsWith(".tsx") && !file.endsWith("_layout.tsx"))
    .map((file) => file.slice(0, -".tsx".length).split(path.sep).join("/"));
  const layout = fs.readFileSync(path.join(screens, "_layout.tsx"), "utf8");
  const guarded = [
    ...layout.matchAll(/<Stack\.Protected[\s\S]*?<\/Stack\.Protected>/g),
  ]
    .flatMap(([block]) => [...block.matchAll(/name="([^"]+)"/g)])
    .map(([, name]) => name);
  // A screen left out of them would open from a link without signing in.
  assert.deepEqual(guarded.sort(), routes.sort());
});
