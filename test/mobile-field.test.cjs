// Handing over, taking back and inspecting from the phone app.
const assert = require("node:assert/strict");
const { test } = require("node:test");
const { Response } = globalThis;

const mobile = "../apps/mobile/src";
const client = () => import(`${mobile}/api/client.ts`);
const session = () => import(`${mobile}/session/session.ts`);
const messages = () => import(`${mobile}/session/messages.ts`);
const sheet = () => import(`${mobile}/asset/sheet.ts`);
const field = () => import(`${mobile}/asset/field.ts`);

const ORGANIZATION = "0190a1b2-0000-4000-8000-000000000001";
const ASSET = "0190a1b2-0000-4000-8000-000000000002";
const CART = "0190a1b2-0000-4000-8000-000000000003";
const BASE = `/organizations/${ORGANIZATION}`;
const ITEM = `${BASE}/assets/${ASSET}`;

const json = (status, body) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
const ANSWER = {
  account: { id: "account-1", email: "ana@example.test" },
  organizations: [
    { id: ORGANIZATION, name: "Primera Compañía", role: "Operador" },
  ],
};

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
  const sessions = createSessionController(api, {
    read: async () => "app.t",
    save: async () => {},
    clear: async () => {},
  });
  await sessions.open();
  return { sessions, sent };
}

const RETURNED = {
  operationId: "op",
  organizationId: ORGANIZATION,
  assetId: ASSET,
  kind: "return",
  body: { operationId: "op", kind: "return" },
};
const movement = {
  id: "m1",
  assetId: ASSET,
  kind: "return",
  personId: "ana",
  from: null,
  to: null,
  dueOn: null,
  note: null,
  recordedAt: "2026-12-27T13:00:00.000Z",
};

test("what is sent goes with the token, and its answer is checked", async () => {
  const { sessions, sent } = await signedIn(
    json(201, { movement }),
    json(200, { movement }),
    json(201, { nom: "Hacha" }),
    json(409, { message: "The asset is already assigned" }),
  );
  const send = () => sessions.record(RETURNED);
  assert.deepEqual(await send(), { status: "sent", value: movement });
  assert.equal(sent[1].url, `http://server.test/api/v1${ITEM}/movements`);
  assert.equal(sent[1].init.method, "POST");
  assert.equal(sent[1].init.body, '{"operationId":"op","kind":"return"}');
  assert.deepEqual(sent[1].init.headers, {
    authorization: "Bearer app.t",
    "content-type": "application/json",
  });
  assert.equal(sent[1].init.credentials, "omit");
  // A retry is answered 200 with what was already recorded.
  assert.equal((await send()).status, "sent");
  await assert.rejects(send(), { status: 201 });
  await assert.rejects(send(), {
    status: 409,
    reason: "The asset is already assigned",
  });
});

test("a refused change shows that the session ended", async () => {
  const { sessions } = await signedIn(json(403, {}), json(403, {}));
  await assert.rejects(sessions.record(RETURNED), { status: 403 });
  assert.deepEqual(sessions.current(), { status: "signed-out", ended: true });
});

const asset = (changes) => ({
  id: ASSET,
  code: "H-01",
  name: "Hacha",
  categoryId: "tools",
  placeId: "shelf",
  containerId: null,
  state: "OPERATIVO",
  brand: null,
  model: null,
  serialNumber: null,
  acquisitionDate: null,
  expiryDate: null,
  cost: null,
  usefulLifeMonths: null,
  residualValue: 0,
  ...changes,
});
const person = (id, name, active = true) => ({
  id,
  name,
  rut: "11111111-1",
  active,
  userId: null,
});
const HELD = {
  personId: "ana",
  since: "2026-03-09T15:00:00.000Z",
  dueOn: "2026-04-01",
};

const answers = (changes, { holder = null, ...more } = {}) => ({
  [ITEM]: { asset: asset(changes) },
  [`${BASE}/categories`]: {
    categories: [
      { id: "tools", group: "MaterialMenor", name: "Hachas" },
      { id: "trucks", group: "MaterialMayor", name: "Carros" },
    ],
  },
  [`${BASE}/places`]: {
    places: [{ id: "shelf", parentId: null, name: "Estante 3" }],
  },
  [`${ITEM}/valuation`]: { valuation: { currentValue: 0 } },
  [`${ITEM}/movements`]: { holder, movements: [] },
  [`${BASE}/people`]: {
    people: [person("ana", "Ana Soto"), person("luis", "Luis Paz", false)],
  },
  ...more,
});

/** Answers each address as given; what is not given is not found. */
function asking(given) {
  const asked = [];
  const ask = async (address, read) => {
    const { ApiError } = await client();
    asked.push(address);
    const value = read(given[address]);
    if (value === undefined) throw new ApiError(404);
    return value;
  };
  return { ask, asked };
}

const rows = (read) =>
  Object.fromEntries(read.rows.map(({ label, value }) => [label, value]));

test("the sheet offers what the role and the asset allow", async () => {
  const { loadSheet } = await sheet();
  const offered = async (role, changes, more) =>
    (
      await loadSheet(
        asking(answers(changes, more)).ask,
        ORGANIZATION,
        ASSET,
        role,
      )
    ).actions;
  const all = { assign: true, giveBack: false, inspect: true };
  const none = { assign: false, giveBack: false, inspect: false };
  for (const role of ["Administrador", "EncargadoMaterial", "Operador"])
    assert.deepEqual(await offered(role), all, role);
  for (const role of ["Consulta", "Otro", undefined])
    assert.deepEqual(await offered(role), none, String(role));
  assert.deepEqual(await offered("Operador", {}, { holder: HELD }), {
    assign: false,
    giveBack: true,
    inspect: true,
  });
  assert.deepEqual(await offered("Operador", { state: "EN_MANTENCION" }), {
    ...all,
    assign: false,
  });
  assert.deepEqual(await offered("Operador", { state: "DE_BAJA" }), none);
  // A cart is not handed over to a person.
  assert.deepEqual(await offered("Operador", { categoryId: "trucks" }), {
    ...all,
    assign: false,
  });
});

test("the sheet says who holds the asset, and offers no movement when it cannot know", async () => {
  const { loadSheet } = await sheet();
  const load = (more) =>
    loadSheet(asking(answers({}, more)).ask, ORGANIZATION, ASSET, "Operador");
  assert.equal(rows(await load()).Asignación, "No está asignado a nadie.");
  assert.equal(
    rows(await load({ holder: HELD })).Asignación,
    "Asignado a Ana Soto desde el 09-03-2026. Debe volver el 01-04-2026.",
  );
  assert.equal(
    rows(await load({ holder: HELD, [`${BASE}/people`]: undefined }))
      .Asignación,
    "Asignado a una persona desde el 09-03-2026. Debe volver el 01-04-2026.",
  );
  const unknown = await load({ [`${ITEM}/movements`]: undefined });
  assert.equal(rows(unknown).Asignación, "No disponible");
  assert.deepEqual(unknown.actions, {
    assign: false,
    giveBack: false,
    inspect: true,
  });
});

test("only active people are offered to receive material", async () => {
  const { loadPeople } = await field();
  const people = await loadPeople(asking(answers()).ask, ORGANIZATION, ASSET);
  assert.deepEqual(
    people.map(({ name }) => name),
    ["Ana Soto"],
  );
});

test("a return may go to a place or a cart, never a cart into a cart", async () => {
  const { loadDestinations } = await field();
  const truck = (id, code) =>
    asset({ id, code, name: "Carro", categoryId: "trucks" });
  const carts = {
    [`${BASE}/assets?categoryId=trucks`]: {
      assets: [truck(CART, "B-1")],
      containers: [],
      nextCursor: "a b",
    },
    [`${BASE}/assets?categoryId=trucks&cursor=a%20b`]: {
      assets: [truck(ASSET, "B-2")],
      containers: [],
      nextCursor: null,
    },
  };
  const read = await loadDestinations(
    asking(answers({}, carts)).ask,
    ORGANIZATION,
    ASSET,
  );
  assert.deepEqual(
    read.places.map(({ id, path }) => [id, path]),
    [["shelf", "Estante 3"]],
  );
  // Every page, and the asset itself is no destination.
  assert.deepEqual(
    read.carts.map(({ code }) => code),
    ["B-1"],
  );
  assert.equal(read.cartsAllowed, true);

  const { ask, asked } = asking(answers({ categoryId: "trucks" }, carts));
  const cart = await loadDestinations(ask, ORGANIZATION, ASSET);
  assert.equal(cart.cartsAllowed, false);
  assert.deepEqual(cart.carts, []);
  assert.ok(!asked.some((address) => address.includes("?")), asked.join());
});

test("the checklist is that of the asset's category, which may have none", async () => {
  const { loadChecklist } = await field();
  const checklist = {
    categoryId: "tools",
    version: 2,
    items: [{ text: "Filo", critical: true }],
    updatedAt: "2026-01-01T00:00:00.000Z",
  };
  const address = `${BASE}/maintenance/checklists/tools`;
  for (const expected of [checklist, null])
    assert.deepEqual(
      await loadChecklist(
        asking(answers({}, { [address]: { checklist: expected } })).ask,
        ORGANIZATION,
        ASSET,
      ),
      expected,
    );
});

test("an address that names no asset asks nothing", async () => {
  const { loadChecklist, loadDestinations, loadPeople } = await field();
  const { ask, asked } = asking({});
  for (const load of [
    () => loadPeople(ask, "../logout", ASSET),
    // The assign screen writes the asset into the path it posts to.
    () => loadPeople(ask, ORGANIZATION, "x/y"),
    () => loadDestinations(ask, ORGANIZATION, "x/y"),
    () => loadChecklist(ask, undefined, ASSET),
  ])
    await assert.rejects(load(), { status: 404 });
  assert.deepEqual(asked, []);
});

test("what a form records names its asset, and what failed of a checklist", async () => {
  const { recordInspection, recordMovement } = await field();
  const sent = [];
  const keep = async (action) => sent.push(action);
  const items = [
    { text: "Sin daños", critical: true },
    { text: "Limpio", critical: false },
  ];
  const inspect = (operationId, ...answers) =>
    recordInspection(
      keep,
      ORGANIZATION,
      ASSET,
      { operationId, results: answers.map((answer) => ({ answer })) },
      { items },
    );
  await recordMovement(keep, ORGANIZATION, ASSET, {
    operationId: "a",
    kind: "return",
  });
  await inspect("b", "CUMPLE", "NO_CUMPLE");
  await inspect("c", "NO_CUMPLE", "CUMPLE");
  assert.deepEqual(sent[0], {
    operationId: "a",
    organizationId: ORGANIZATION,
    assetId: ASSET,
    kind: "return",
    body: { operationId: "a", kind: "return" },
  });
  assert.deepEqual(
    sent
      .slice(1)
      .map(({ kind, items: texts, failed }) => [kind, texts, failed]),
    [
      ["inspection", ["Sin daños", "Limpio"], false],
      ["inspection", ["Sin daños", "Limpio"], true],
    ],
  );
});

test("a day is typed as the app writes it", async () => {
  const { typedDay } = await field();
  const read = (text) => {
    const { day, partial } = typedDay(text);
    return partial ? "partial" : day;
  };
  assert.equal(read(""), "");
  assert.equal(read("  "), "");
  assert.equal(read("05-01-2027"), "2027-01-05");
  assert.equal(read(" 5/1/2027 "), "2027-01-05");
  for (const text of ["05-01", "05-01-27", "2027-01-05", "hoy"])
    assert.equal(read(text), "partial", text);
});

test("why a movement was not recorded is worded as on the web", async () => {
  const { movementProblem } = await messages();
  const { ApiError } = await client();
  assert.equal(
    movementProblem(
      new ApiError(409, "The asset is already assigned"),
      "assignment",
    ),
    "No se registró la asignación: el activo ya está asignado.",
  );
  assert.equal(
    movementProblem(new ApiError(409, "Something else"), "return"),
    "No se registró la devolución: el activo cambió mientras tanto. Revise su ficha e inténtelo de nuevo.",
  );
  assert.match(
    movementProblem(new ApiError(403), "return"),
    /^No se registró la devolución: su cuenta no tiene permiso/,
  );
  assert.equal(
    movementProblem(new ApiError(404), "assignment"),
    "No se registró la asignación: el activo o la persona ya no existe.",
  );
  assert.match(
    movementProblem(new ApiError(400), "assignment"),
    /que la fecha de devolución no sea anterior a hoy/,
  );
  // Without an answer it may have been recorded: sending again is safe.
  // A 408 can come after the work was done.
  for (const status of [null, 201, 408, 502])
    assert.match(
      movementProblem(new ApiError(status), "assignment"),
      /^No se pudo confirmar que se registró la asignación\. .* no se registrará dos veces\.$/,
      String(status),
    );
});

test("why an inspection was not recorded is worded as on the web", async () => {
  const { inspectionProblem } = await messages();
  const { ApiError } = await client();
  assert.equal(
    inspectionProblem(
      new ApiError(409, "The checklist changed since it was read"),
    ),
    "No se registró la inspección: la pauta cambió mientras se completaba. Se cargó la nueva: complete la inspección otra vez.",
  );
  assert.equal(
    inspectionProblem(new ApiError(404)),
    "No se registró la inspección: el activo ya no existe.",
  );
  assert.match(
    inspectionProblem(new ApiError(null)),
    /^No se pudo confirmar que se registró la inspección\. .* no se registrará dos veces\.$/,
  );
});
