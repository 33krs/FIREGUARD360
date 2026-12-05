// The web's side of the movements of an asset (S9.5, S9.6, S9.8): who may record
// them and what each role is offered, what each form sends, how a retry is kept
// safe, what the answers are taken for and what a person is told.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { createRequire } = require("node:module");
const { load, plain } = require("../scripts/fixtures/inventory-load.cjs");

const { Response } = globalThis;

// The web's own copy, as its code gets it.
const { QueryClient, QueryObserver } = createRequire(
  require.resolve("../apps/web/package.json"),
)("@tanstack/react-query");

const organizations = () =>
  import("../apps/web/src/organizations/organizations.ts");
const paths = () => import("../apps/web/src/inventory/paths.ts");
const movements = () =>
  import("../apps/web/src/inventory/movements/movement.ts");
const movementForm = () =>
  import("../apps/web/src/inventory/movements/movement-form.ts");
const store = () => import("../apps/web/src/inventory/inventory-store.ts");
const messages = () => import("../apps/web/src/inventory/messages.ts");
const http = () => import("../apps/web/src/api/http.ts");
const session = () => import("../apps/web/src/session/session.ts");

const ORG = "11111111-1111-4111-8111-111111111111";
const ID = "33333333-3333-4333-8333-333333333333";
const PERSON = "44444444-4444-4444-8444-444444444444";
const PLACE = "55555555-5555-4555-8555-555555555555";
const CART = "66666666-6666-4666-8666-666666666666";
const OPERATION = "77777777-7777-4777-8777-777777777777";
const ROUTE = `/api/v1/organizations/${ORG}`;
const ANA = {
  account: { id: "a-1", email: "ana@example.test" },
  organizations: [{ id: ORG, name: "Primera", role: "Operador" }],
};

const json = (status, body) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

/** What a person typed, by field; the rest is empty. */
const typed = (fields) => (name) => fields[name] ?? "";

/** An assignment as the API answers it. */
const ASSIGNED = {
  id: "m-3",
  kind: "assignment",
  assetId: ID,
  personId: PERSON,
  from: null,
  to: null,
  dueOn: "2026-12-10",
  note: "Para el simulacro",
  recordedAt: new Date(2026, 11, 5, 14, 30).toISOString(),
};
const RETURNED = {
  ...ASSIGNED,
  id: "m-4",
  kind: "return",
  from: { placeId: PLACE, containerId: null },
  to: { placeId: PLACE, containerId: null },
  dueOn: null,
  note: null,
};
const TRANSFERRED = {
  ...RETURNED,
  id: "m-1",
  kind: "transfer",
  personId: null,
  to: { placeId: null, containerId: CART },
};
const HOLDER = {
  personId: PERSON,
  since: ASSIGNED.recordedAt,
  dueOn: "2026-12-10",
};
const HOLDING = {
  assetId: ID,
  code: "BX-04",
  name: "Pitón de 52 mm",
  since: ASSIGNED.recordedAt,
  dueOn: null,
};

/** Signed in as Ana; every other request gets what `reply` gives. */
function server(t, reply) {
  const asked = [];
  t.mock.method(globalThis, "fetch", async (route, init = {}) => {
    if (route === "/api/v1/session") return json(200, ANA);
    asked.push({ route: `${init.method ?? "GET"} ${route}`, init });
    return reply(route, init);
  });
  return asked;
}

/** A client that shows Ana's session, as the screens do. */
async function showingAna() {
  const client = new QueryClient();
  const { sessionQuery } =
    await import("../apps/web/src/session/session-store.ts");
  await client.fetchQuery(sessionQuery);
  return client;
}

const record = async (client, body, change) =>
  (await store()).recordMovement(client, ORG, {
    account: "a-1",
    assetId: ID,
    body,
    ...change,
  });

test("web movements: the three roles that record are offered the controls, and Consulta is not", async () => {
  const { canRecordMovements, canManageInventory } = await organizations();
  const roles = [
    "Administrador",
    "EncargadoMaterial",
    "Operador",
    "Consulta",
    "Nuevo",
    "operador",
    "toString",
  ];
  assert.deepEqual(roles.map(canRecordMovements), [
    true,
    true,
    true,
    false,
    false,
    false,
    false,
  ]);
  // Apart from managing the inventory: an operator records but does not edit.
  assert.equal(canManageInventory("Operador"), false);
});

test("web movements: the roles agree with the API's", () => {
  const source = fs.readFileSync(
    path.join(__dirname, "../apps/api/src/modules/identidad/http/access.ts"),
    "utf8",
  );
  // The roles of the block that grants `movement:record`, in the API's order.
  const granted = [...source.matchAll(/(\w+): Object\.freeze\(\[([^\]]*)\]/g)]
    .filter(([, , permissions]) => permissions.includes('"movement:record"'))
    .map(([, role]) => role);
  assert.deepEqual(granted, ["Operador", "EncargadoMaterial", "Administrador"]);
});

test("web movements: a person has a page of their own", async () => {
  const { inventoryPaths } = await paths();
  assert.equal(
    inventoryPaths("o-1").person("p-1"),
    "/organizaciones/o-1/personas/p-1",
  );
});

test("web movements: the history and the holder are read, or refused whole", async () => {
  const { readHistory, readMovement, readHoldings } = await movements();
  const history = { holder: HOLDER, movements: [ASSIGNED, RETURNED] };
  assert.deepEqual(readHistory(history), history);
  assert.deepEqual(readHistory({ holder: null, movements: [] }), {
    holder: null,
    movements: [],
  });
  assert.deepEqual(readMovement({ movement: TRANSFERRED }), TRANSFERRED);
  assert.deepEqual(readHoldings({ holdings: [HOLDING] }), [HOLDING]);
  assert.deepEqual(readHoldings({ holdings: [] }), []);

  for (const body of [
    undefined,
    null,
    "<!doctype html>",
    {},
    { holder: null },
    { movements: [] },
    { holder: undefined, movements: [] },
    { holder: { personId: PERSON }, movements: [] },
    { holder: { ...HOLDER, since: 1 }, movements: [] },
    { holder: { ...HOLDER, dueOn: undefined }, movements: [] },
    { holder: null, movements: [null] },
    { holder: null, movements: {} },
  ])
    assert.equal(readHistory(body), undefined, JSON.stringify(body));
  for (const wrong of [
    { id: 1 },
    { kind: "lend" },
    { kind: undefined },
    { assetId: null },
    { personId: undefined },
    { from: {} },
    { to: { placeId: 1, containerId: null } },
    { dueOn: 20261210 },
    { note: undefined },
    { recordedAt: null },
  ]) {
    const movement = { ...ASSIGNED, ...wrong };
    assert.equal(readMovement({ movement }), undefined, JSON.stringify(wrong));
    assert.equal(
      readHistory({ holder: null, movements: [ASSIGNED, movement] }),
      undefined,
    );
  }
  assert.equal(readMovement({}), undefined);
  for (const body of [
    undefined,
    {},
    { holdings: {} },
    { holdings: [null] },
    { holdings: [{ ...HOLDING, code: undefined }] },
    { holdings: [{ ...HOLDING, since: 1 }] },
    { holdings: [{ ...HOLDING, dueOn: undefined }] },
  ])
    assert.equal(readHoldings(body), undefined, JSON.stringify(body));
});

test("web movements: only what applies to the asset is offered", async () => {
  const { availableMovements } = await movements();
  const offered = (state, isCart, holder) =>
    availableMovements({ state, isCart, holder });
  const none = { assign: false, giveBack: false, transfer: false };
  // Free and operative: assign it, or move it.
  assert.deepEqual(offered("OPERATIVO", false, null), {
    assign: true,
    giveBack: false,
    transfer: true,
  });
  // A cart is never assigned (Material Mayor), but it is moved.
  assert.deepEqual(offered("OPERATIVO", true, null), {
    assign: false,
    giveBack: false,
    transfer: true,
  });
  // In maintenance it can be moved but not assigned.
  assert.deepEqual(offered("EN_MANTENCION", false, null), {
    assign: false,
    giveBack: false,
    transfer: true,
  });
  // Assigned: it can only come back, whatever its state.
  for (const state of ["OPERATIVO", "EN_MANTENCION"])
    assert.deepEqual(offered(state, false, HOLDER), {
      assign: false,
      giveBack: true,
      transfer: false,
    });
  // Retired: nothing.
  assert.deepEqual(offered("DE_BAJA", false, null), none);
  assert.deepEqual(offered("DE_BAJA", true, null), none);
  // A state the web does not know yet is not assigned.
  assert.deepEqual(offered("NUEVO", false, null), {
    assign: false,
    giveBack: false,
    transfer: true,
  });
});

test("web movements: who holds the asset is said with the day it began and the day it is due", async () => {
  const { holderText, formatMoment } = await movements();
  assert.equal(
    holderText(HOLDER, "Ana Pérez"),
    "Asignado a Ana Pérez desde el 05-12-2026. Debe volver el 10-12-2026.",
  );
  assert.equal(
    holderText({ ...HOLDER, dueOn: null }, "Ana Pérez"),
    "Asignado a Ana Pérez desde el 05-12-2026.",
  );
  // Who it is not known: it is not made up.
  assert.equal(
    holderText({ ...HOLDER, dueOn: null }, undefined),
    "Asignado a una persona desde el 05-12-2026.",
  );
  // The moment is the viewer's own, as the day was.
  assert.equal(formatMoment(ASSIGNED.recordedAt), "05-12-2026 14:30");
  assert.equal(
    formatMoment(new Date(2026, 0, 2, 3, 4).toISOString()),
    "02-01-2026 03:04",
  );
});

test("web movements: each movement of the history says what happened", async () => {
  const { movementText } = await movements();
  const names = {
    person: (id) => (id === PERSON ? "Ana Pérez" : "una persona"),
    where: ({ placeId, containerId }) =>
      placeId ? "Sala de máquinas" : containerId ? "Carro B-1" : "Sin dato",
  };
  assert.deepEqual(movementText(ASSIGNED, names), {
    title: "Asignación",
    detail: "A Ana Pérez. Devolución comprometida: 10-12-2026.",
  });
  assert.deepEqual(movementText({ ...ASSIGNED, dueOn: null }, names), {
    title: "Asignación",
    detail: "A Ana Pérez.",
  });
  assert.deepEqual(movementText(RETURNED, names), {
    title: "Devolución",
    detail: "De Ana Pérez. Queda en Sala de máquinas.",
  });
  assert.deepEqual(movementText(TRANSFERRED, names), {
    title: "Traslado",
    detail: "De Sala de máquinas a Carro B-1.",
  });
  assert.deepEqual(
    movementText({ ...RETURNED, personId: "someone-gone" }, names).detail,
    "De una persona. Queda en Sala de máquinas.",
  );
});

test("web movements: an assignment names an active person, and may name a day and a note", async () => {
  const { readAssignment } = await movementForm();
  const read = (fields, incomplete = []) =>
    readAssignment(typed(fields), new Set(incomplete), "2026-12-05");
  assert.deepEqual(read({ personId: PERSON }), {
    errors: {},
    body: { kind: "assignment", personId: PERSON },
  });
  assert.deepEqual(
    read({
      personId: PERSON,
      dueOn: "2026-12-10",
      note: "  Para el simulacro \n",
    }),
    {
      errors: {},
      body: {
        kind: "assignment",
        personId: PERSON,
        dueOn: "2026-12-10",
        note: "Para el simulacro",
      },
    },
  );
  // A note of spaces is no note.
  assert.deepEqual(read({ personId: PERSON, note: "   " }).body, {
    kind: "assignment",
    personId: PERSON,
  });
  assert.deepEqual(read({}).errors, { personId: "Elija una persona." });
  // The day it is due is today or later, as the API takes it.
  assert.deepEqual(read({ personId: PERSON, dueOn: "2026-12-05" }).errors, {});
  assert.deepEqual(read({ personId: PERSON, dueOn: "2026-12-04" }).errors, {
    dueOn: "La fecha no puede ser anterior a hoy.",
  });
  const DAY = "Escriba una fecha completa o deje el campo en blanco.";
  // A day typed only in part reaches the form as empty.
  assert.deepEqual(read({ personId: PERSON }, ["dueOn"]).errors, {
    dueOn: DAY,
  });
  for (const dueOn of ["2026-02-30", "10-12-2026", "275760-01-01"])
    assert.deepEqual(
      read({ personId: PERSON, dueOn }).errors,
      { dueOn: DAY },
      dueOn,
    );
  // The note has the limits of the reason of a baja.
  assert.deepEqual(read({ personId: PERSON, note: "x".repeat(501) }).errors, {
    note: "Use hasta 500 caracteres.",
  });
  assert.deepEqual(
    read({ personId: PERSON, note: "x".repeat(500) }).errors,
    {},
  );
  assert.deepEqual(read({ personId: PERSON, note: "a\u0007b" }).errors, {
    note: "Quite los caracteres que no se pueden guardar.",
  });
  assert.deepEqual(read({ personId: PERSON, note: "​" }).errors, {
    note: "Escriba una nota que se pueda leer.",
  });
  // A note may take more than one line.
  assert.deepEqual(
    read({ personId: PERSON, note: "Uno\r\ndos" }).body.note,
    "Uno\ndos",
  );
  // Each field at fault is said, together.
  assert.deepEqual(
    read({ dueOn: "2026-12-01", note: "x".repeat(501) }).errors,
    {
      personId: "Elija una persona.",
      dueOn: "La fecha no puede ser anterior a hoy.",
      note: "Use hasta 500 caracteres.",
    },
  );
});

test("web movements: a return keeps the asset where it was unless a place or a cart is chosen", async () => {
  const { readReturn } = await movementForm();
  const read = (fields) => readReturn(typed(fields));
  const BODY = { kind: "return" };
  // Left as it comes: back where it was kept.
  assert.deepEqual(read({}), { errors: {}, body: BODY });
  assert.deepEqual(read({ location: "kept", placeId: PLACE }), {
    errors: {},
    body: BODY,
  });
  assert.deepEqual(read({ location: "place", placeId: PLACE }).body, {
    kind: "return",
    placeId: PLACE,
  });
  // Only the one chosen travels.
  assert.deepEqual(
    read({ location: "cart", placeId: PLACE, containerId: CART }).body,
    { kind: "return", containerId: CART },
  );
  assert.deepEqual(read({ location: "place" }).errors, {
    placeId: "Elija un lugar.",
  });
  assert.deepEqual(read({ location: "cart", placeId: PLACE }).errors, {
    containerId: "Elija un carro.",
  });
  assert.deepEqual(read({ note: " Entregado completo " }).body, {
    kind: "return",
    note: "Entregado completo",
  });
  assert.deepEqual(read({ note: "x".repeat(501) }).errors, {
    note: "Use hasta 500 caracteres.",
  });
});

test("web movements: a transfer names exactly one place or cart", async () => {
  const { readTransfer } = await movementForm();
  const read = (fields) => readTransfer(typed(fields));
  assert.deepEqual(read({ location: "place", placeId: PLACE }), {
    errors: {},
    body: { kind: "transfer", placeId: PLACE },
  });
  // Without a choice it is a place, as in a new asset.
  assert.deepEqual(read({ placeId: PLACE }).body, {
    kind: "transfer",
    placeId: PLACE,
  });
  assert.deepEqual(
    read({ location: "cart", placeId: PLACE, containerId: CART }).body,
    { kind: "transfer", containerId: CART },
  );
  assert.deepEqual(read({}).errors, { placeId: "Elija un lugar." });
  assert.deepEqual(read({ location: "cart" }).errors, {
    containerId: "Elija un carro.",
  });
  // A transfer has no "where it was": that is a return's.
  assert.deepEqual(read({ location: "kept" }).errors, {
    placeId: "Elija un lugar.",
  });
  assert.deepEqual(read({ placeId: PLACE, note: "Por el simulacro" }).body, {
    kind: "transfer",
    placeId: PLACE,
    note: "Por el simulacro",
  });
});

test("web movements: a retry keeps its operation, and another request has its own", async () => {
  const { operationFor } = await movementForm();
  const ids = ["id-1", "id-2", "id-3"];
  const generate = () => ids.shift();
  const request = { kind: "transfer", placeId: PLACE };
  const first = operationFor(undefined, request, generate);
  assert.equal(first.operationId, "id-1");
  // The same request again, as after an answer that never came: the same
  // operation, so that it is recorded once.
  const again = operationFor(first, { ...request }, generate);
  assert.equal(again.operationId, "id-1");
  assert.deepEqual(again, first);
  // Something else was asked: the API would refuse one operation for two.
  assert.equal(
    operationFor(first, { ...request, note: "Otra cosa" }, generate)
      .operationId,
    "id-2",
  );
  assert.equal(
    operationFor(first, { kind: "transfer", containerId: CART }, generate)
      .operationId,
    "id-3",
  );
  assert.deepEqual(ids, []);
});

test("web movements: a movement is sent to its asset in the name of the screen's account", async (t) => {
  const asked = server(t, () => json(201, { movement: ASSIGNED }));
  const client = await showingAna();
  const body = {
    operationId: OPERATION,
    kind: "assignment",
    personId: PERSON,
    dueOn: "2026-12-10",
  };
  assert.deepEqual(await record(client, body), ASSIGNED);
  assert.equal(asked.length, 1);
  assert.equal(asked[0].route, `POST ${ROUTE}/assets/${ID}/movements`);
  assert.equal(asked[0].init.headers["content-type"], "application/json");
  assert.deepEqual(JSON.parse(asked[0].init.body), body);
  // The answer to a retry is 200, with the movement already recorded.
  server(t, () => json(200, { movement: ASSIGNED }));
  assert.deepEqual(await record(client, body), ASSIGNED);
  // The browser has another account now: nothing is sent.
  const other = server(t, () => json(201, { movement: ASSIGNED }));
  const { NotSent } = await session();
  await assert.rejects(record(client, body, { account: "b-1" }), NotSent);
  assert.deepEqual(other, []);
});

test("web movements: a refusal keeps its reason, and what is no movement shows nothing was recorded", async (t) => {
  const { ApiError } = await http();
  const replies = [
    json(409, { message: "The asset is already assigned" }),
    json(200, { movement: { id: 1 } }),
    new Response("<html>proxy</html>", {
      status: 200,
      headers: { "content-type": "text/html" },
    }),
  ];
  server(t, () => replies.shift());
  const client = await showingAna();
  const body = { operationId: OPERATION, kind: "return" };
  const failure = (status, reason) => (error) =>
    error instanceof ApiError &&
    error.status === status &&
    error.reason === reason;
  await assert.rejects(
    record(client, body),
    failure(409, "The asset is already assigned"),
  );
  await assert.rejects(record(client, body), failure(200, undefined));
  await assert.rejects(record(client, body), failure(200, undefined));
});

test("web movements: the asset, its movements and the person's holdings are read again afterwards", async (t) => {
  const { assetQuery, movementsQuery, holdingsQuery, inventoryKey } =
    await store();
  const ASSET = {
    id: ID,
    code: "BX-04",
    name: "Pitón",
    categoryId: ID,
    placeId: PLACE,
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
  };
  const replies = {
    [`${ROUTE}/assets/${ID}`]: { asset: ASSET },
    [`${ROUTE}/assets/${ID}/movements`]: { holder: null, movements: [] },
    [`${ROUTE}/people/${PERSON}/holdings`]: { holdings: [] },
  };
  const asked = server(t, (route, init) =>
    init.method === "POST"
      ? json(201, { movement: ASSIGNED })
      : json(200, replies[route]),
  );
  const client = await showingAna();
  const watched = [
    assetQuery(ORG, ID),
    movementsQuery(ORG, ID),
    holdingsQuery(ORG, PERSON),
  ];
  const stops = watched.map((query) =>
    new QueryObserver(client, query).subscribe(() => {}),
  );
  t.after(() => {
    stops.forEach((stop) => stop());
    client.clear();
  });
  await Promise.all(watched.map((query) => client.fetchQuery(query)));
  // What a screen asks for is under the organization's key.
  for (const { queryKey } of watched)
    assert.deepEqual(queryKey.slice(0, 2), inventoryKey(ORG));
  asked.length = 0;

  await record(client, { operationId: OPERATION, kind: "return" });
  assert.deepEqual(asked.map(({ route }) => route).sort(), [
    `GET ${ROUTE}/assets/${ID}`,
    `GET ${ROUTE}/assets/${ID}/movements`,
    `GET ${ROUTE}/people/${PERSON}/holdings`,
    `POST ${ROUTE}/assets/${ID}/movements`,
  ]);
});

test("web movements: the history and the holdings are read for their own asset and person", async (t) => {
  const { movementsQuery, holdingsQuery } = await store();
  const history = { holder: HOLDER, movements: [ASSIGNED] };
  const asked = server(t, (route) =>
    json(200, route.endsWith("/holdings") ? { holdings: [HOLDING] } : history),
  );
  const client = new QueryClient();
  const read = (query) => client.fetchQuery({ ...query, retry: false });
  const upper = ID.toUpperCase();
  const movementsOf = movementsQuery(ORG, upper);
  assert.deepEqual(movementsOf.queryKey, ["inventory", ORG, "movements", ID]);
  assert.deepEqual(await read(movementsOf), history);
  const holdingsOf = holdingsQuery(ORG, PERSON.toUpperCase());
  assert.deepEqual(holdingsOf.queryKey, ["inventory", ORG, "holdings", PERSON]);
  assert.deepEqual(await read(holdingsOf), [HOLDING]);
  assert.deepEqual(
    asked.map(({ route }) => route),
    [
      `GET ${ROUTE}/assets/${ID}/movements`,
      `GET ${ROUTE}/people/${PERSON}/holdings`,
    ],
  );
});

test("web movements: an address that names no asset or person asks nothing of the server", async (t) => {
  const { movementsQuery, holdingsQuery } = await store();
  const asked = server(t, () => json(200, {}));
  for (const [query, id] of [
    [movementsQuery, "no-existe"],
    [movementsQuery, "../../../session"],
    [movementsQuery, `${ID}/../x`],
    [holdingsQuery, "no-existe"],
    [holdingsQuery, ""],
    [holdingsQuery, `${PERSON}/../x`],
  ])
    await assert.rejects(
      new QueryClient().fetchQuery({ ...query(ORG, id), retry: false }),
      { name: "ApiError", status: 404 },
      id,
    );
  assert.deepEqual(asked, []);
  // And an answer that is not understood is no history.
  server(t, () => json(200, { holder: 1 }));
  await assert.rejects(
    new QueryClient().fetchQuery({
      ...movementsQuery(ORG, ID),
      retry: false,
    }),
    { name: "ApiError", status: 200 },
  );
});

test("web movements: a refused movement says why, and each refusal of the API has its words", async () => {
  const { ApiError } = await http();
  const { NotSent } = await session();
  const { movementProblem } = await messages();
  const said = (kind, status, reason) =>
    movementProblem(new ApiError(status, reason), kind);
  const NOT = {
    assignment: "No se registró la asignación",
    return: "No se registró la devolución",
    transfer: "No se registró el traslado",
  };

  // Nothing was sent, or what came back cannot say whether it was recorded.
  assert.equal(
    movementProblem(new NotSent(), "assignment"),
    `${NOT.assignment}: la sesión cambió.`,
  );
  assert.equal(
    movementProblem(new NotSent(new ApiError(null)), "return"),
    `${NOT.return}. No se pudo conectar con el servidor. Revise su conexión e inténtelo de nuevo.`,
  );
  for (const status of [null, 200, 502, 504])
    assert.equal(
      said("transfer", status),
      "No se pudo confirmar que se registró el traslado. " +
        (status === 200
          ? "El servidor tuvo un problema. Inténtelo de nuevo en unos minutos."
          : "No se pudo conectar con el servidor. Revise su conexión e inténtelo de nuevo.") +
        " Puede enviarlo de nuevo sin cambiar nada: no se registrará dos veces.",
      `${status}`,
    );

  assert.equal(
    said("assignment", 400),
    `${NOT.assignment}: el servidor no aceptó los datos. Revíselos, y que la fecha de devolución no sea anterior a hoy, e inténtelo de nuevo.`,
  );
  assert.equal(
    said("transfer", 400),
    `${NOT.transfer}: el servidor no aceptó los datos. Revíselos e inténtelo de nuevo.`,
  );
  for (const kind of Object.keys(NOT))
    assert.equal(
      said(kind, 403),
      `${NOT[kind]}: su cuenta no tiene permiso para registrar movimientos. Puede que su rol haya cambiado; si cree que es un error, inténtelo de nuevo.`,
    );
  assert.equal(
    said("assignment", 404),
    `${NOT.assignment}: el activo o la persona ya no existe.`,
  );
  for (const kind of ["return", "transfer"])
    assert.equal(
      said(kind, 404),
      `${NOT[kind]}: el activo, el lugar o el carro ya no existe.`,
    );
  // A refusal that has no words of its own is told as it is.
  assert.equal(
    said("return", 429),
    "No se pudo registrar la devolución. El servidor tuvo un problema. Inténtelo de nuevo en unos minutos.",
  );
  // A broken server may have recorded it before it broke: that is in doubt.
  assert.equal(
    said("return", 500),
    "No se pudo confirmar que se registró la devolución. El servidor tuvo un problema. Inténtelo de nuevo en unos minutos. Puede enviarlo de nuevo sin cambiar nada: no se registrará dos veces.",
  );
});

test("web movements: each conflict is told apart by its reason", async () => {
  const { ApiError } = await http();
  const { movementProblem } = await messages();
  const said = (kind, reason) =>
    movementProblem(new ApiError(409, reason), kind);
  const NOT = "No se registró la asignación";
  const CASES = [
    [
      "Only an operative asset can be assigned",
      "solo se puede asignar un activo operativo.",
    ],
    ["A cart cannot be assigned", "un carro no se asigna a una persona."],
    ["The asset is already assigned", "el activo ya está asignado."],
    [
      "An inactive person cannot receive material",
      "esa persona está inactiva y no recibe material nuevo.",
    ],
  ];
  for (const [reason, message] of CASES)
    assert.equal(said("assignment", reason), `${NOT}: ${message}`, reason);
  assert.equal(
    said("return", "The asset is not assigned"),
    "No se registró la devolución: el activo no está asignado.",
  );
  const TRANSFER = "No se registró el traslado";
  for (const [reason, message] of [
    [
      "A decommissioned asset cannot be transferred",
      "el activo está dado de baja.",
    ],
    [
      "An assigned asset cannot be transferred until it is returned",
      "el activo está asignado. Devuélvalo antes de trasladarlo.",
    ],
    ["The asset is already there", "el activo ya está ahí."],
    [
      "The asset cannot hold others: a cart is a Material Mayor asset in a place, not retired nor deleted",
      "el carro elegido no puede contener otros. Un carro es un activo de Material Mayor, en un lugar y sin baja.",
    ],
    [
      "An asset of Material Mayor cannot be inside a cart",
      "un activo de Material Mayor no puede estar dentro de un carro.",
    ],
    [
      "That operation was already used for another request",
      "ese envío ya se usó para otra solicitud. Cierre el formulario y empiece de nuevo.",
    ],
    [
      "Something the web does not know",
      "el activo cambió mientras tanto. Revise su ficha e inténtelo de nuevo.",
    ],
    [
      undefined,
      "el activo cambió mientras tanto. Revise su ficha e inténtelo de nuevo.",
    ],
  ])
    assert.equal(said("transfer", reason), `${TRANSFER}: ${message}`, reason);
});

test("web movements: the reasons it reads are the ones the API gives", async () => {
  const { ApiError } = await http();
  const { movementProblem } = await messages();
  // Every refusal of the rules has words of its own: a reason reworded in the
  // API would turn its message into the general one without a test noticing.
  const { REFUSALS } = plain(load("modules/movimientos/dominio/movement.ts"));
  const general = movementProblem(
    new ApiError(409, "Something the web does not know"),
    "transfer",
  );
  for (const reason of Object.values(REFUSALS))
    assert.notEqual(
      movementProblem(new ApiError(409, reason), "transfer"),
      general,
      reason,
    );
  const application = fs.readFileSync(
    path.join(
      __dirname,
      "../apps/api/src/modules/movimientos/aplicacion/movements.ts",
    ),
    "utf8",
  );
  assert.ok(
    application.includes(
      '"That operation was already used for another request"',
    ),
  );
});

test("web movements: what an assignment now refuses elsewhere is told as that, not as something else", async () => {
  const { ApiError } = await http();
  const { decommissionProblem, deleteProblem, saveProblem } = await messages();
  const refused = (reason) => new ApiError(409, reason);
  // A baja waits until the asset is returned.
  assert.equal(
    decommissionProblem(
      refused(
        "An assigned asset cannot be decommissioned until it is returned",
      ),
    ),
    "No se registró la baja: el activo está asignado. Devuélvalo primero.",
  );
  // An asset that ever moved stays in the history.
  assert.equal(
    deleteProblem(
      refused(
        "An asset with movements cannot be deleted: it stays in the history",
      ),
    ),
    "No se eliminó el activo: tiene movimientos y se conserva en el historial. Si ya no está en servicio, dé de baja el activo.",
  );
  // What would make a held asset a cart, or a category of held assets one.
  assert.deepEqual(
    saveProblem(
      refused(
        "An assigned asset cannot change to Material Mayor until it is returned",
      ),
      "assets",
    ),
    {
      field: "categoryId",
      message:
        "Este activo está asignado: devuélvalo antes de pasarlo a una categoría de Material Mayor.",
    },
  );
  assert.deepEqual(
    saveProblem(
      refused("A category of assigned assets cannot be Material Mayor"),
      "categories",
    ),
    {
      field: "group",
      message:
        "Hay activos de esta categoría asignados a personas: no puede ser de Material Mayor.",
    },
  );
  // The conflicts they sit beside are as they were.
  assert.equal(
    decommissionProblem(refused(undefined)),
    "No se registró la baja: el activo ya está dado de baja.",
  );
  assert.equal(
    deleteProblem(refused(undefined)),
    "No se eliminó el activo: está dado de baja y no se puede eliminar.",
  );
  assert.equal(saveProblem(refused(undefined), "assets").field, "code");
  assert.equal(saveProblem(refused(undefined), "categories").field, "name");
  // And the reasons are the API's.
  const source = (file) =>
    fs.readFileSync(
      path.join(
        __dirname,
        "../apps/api/src/modules/inventario/aplicacion",
        file,
      ),
      "utf8",
    );
  for (const reason of [
    "An assigned asset cannot be decommissioned until it is returned",
    "An asset with movements cannot be deleted: it stays in the history",
    "An assigned asset cannot change to Material Mayor until it is returned",
  ])
    assert.ok(source("assets.ts").includes(`"${reason}"`), reason);
  assert.ok(
    source("categories.ts").includes(
      '"A category of assigned assets cannot be Material Mayor"',
    ),
  );
});

test("web movements: an edit refused because the asset is inside a cart says so on the category", async () => {
  const { ApiError } = await http();
  const { saveProblem } = await messages();
  const reason = "An asset of Material Mayor cannot be inside a cart";
  // The edit has no field for the cart any more: only the category it changed
  // can carry the message, and what to do about it.
  assert.deepEqual(saveProblem(new ApiError(409, reason), "assets", true), {
    field: "categoryId",
    message:
      "Este activo está dentro de un carro, y uno de Material Mayor no puede estar dentro de uno. Sáquelo primero con Trasladar, en la ficha del activo.",
  });
  // A new asset still has its cart to point at, as before.
  assert.deepEqual(saveProblem(new ApiError(409, reason), "assets"), {
    field: "containerId",
    message: "Un activo de Material Mayor no puede estar dentro de un carro.",
  });
  assert.deepEqual(
    saveProblem(new ApiError(409, reason), "assets", false).field,
    "containerId",
  );
  // The other conflicts of an edit are as they were.
  assert.equal(saveProblem(new ApiError(409), "assets", true).field, "code");
  assert.equal(
    saveProblem(
      new ApiError(409, "A cart with contents must stay Material Mayor"),
      "assets",
      true,
    ).field,
    "categoryId",
  );
});

test("web movements: what is shown is read again whatever the answer, so a refusal shows what the server holds now", async (t) => {
  const { assetQuery, movementsQuery } = await store();
  const { NotSent } = await session();
  const ASSET = {
    id: ID,
    code: "BX-04",
    name: "Pitón",
    categoryId: ID,
    placeId: PLACE,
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
  };
  const replies = {
    [`${ROUTE}/assets/${ID}`]: { asset: ASSET },
    [`${ROUTE}/assets/${ID}/movements`]: { holder: null, movements: [] },
  };
  let answer = () => json(409, { message: "The asset is already assigned" });
  const asked = server(t, (route, init) =>
    init.method === "POST" ? answer() : json(200, replies[route]),
  );
  const client = await showingAna();
  const watched = [assetQuery(ORG, ID), movementsQuery(ORG, ID)];
  const stops = watched.map((query) =>
    new QueryObserver(client, query).subscribe(() => {}),
  );
  t.after(() => {
    stops.forEach((stop) => stop());
    client.clear();
  });
  await Promise.all(watched.map((query) => client.fetchQuery(query)));
  const reads = [
    `GET ${ROUTE}/assets/${ID}`,
    `GET ${ROUTE}/assets/${ID}/movements`,
  ];
  const body = { operationId: OPERATION, kind: "return" };

  // A refusal: the asset may have changed under the form.
  asked.length = 0;
  await assert.rejects(record(client, body), { name: "ApiError", status: 409 });
  assert.deepEqual(asked.map(({ route }) => route).sort(), [
    ...reads,
    `POST ${ROUTE}/assets/${ID}/movements`,
  ]);
  // An answer that never came: it may have been recorded.
  answer = () => {
    throw new TypeError("network down");
  };
  asked.length = 0;
  await assert.rejects(record(client, body), {
    name: "ApiError",
    status: null,
  });
  assert.deepEqual(asked.map(({ route }) => route).sort(), [
    ...reads,
    `POST ${ROUTE}/assets/${ID}/movements`,
  ]);
  // Nothing was sent in the name of another account: nothing is read again.
  asked.length = 0;
  await assert.rejects(record(client, body, { account: "b-1" }), NotSent);
  assert.deepEqual(asked, []);
});
