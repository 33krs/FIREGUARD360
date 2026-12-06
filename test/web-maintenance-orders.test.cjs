// The web's side of maintenance work orders (S7.2, S7.7): how what the API
// answers is read, how a list is asked for, what each form sends and what a
// person is told when an order is refused.
const test = require("node:test");
const assert = require("node:assert/strict");
const { createRequire } = require("node:module");
const { load } = require("../scripts/fixtures/inventory-load.cjs");

const { Response, URLSearchParams } = globalThis;

// The web's own copy, as its code gets it.
const { QueryClient } = createRequire(
  require.resolve("../apps/web/package.json"),
)("@tanstack/react-query");

const orders = () => import("../apps/web/src/maintenance/order.ts");
const store = () => import("../apps/web/src/maintenance/maintenance-store.ts");
const messages = () => import("../apps/web/src/maintenance/messages.ts");
const paths = () => import("../apps/web/src/inventory/paths.ts");
const http = () => import("../apps/web/src/api/http.ts");
const session = () => import("../apps/web/src/session/session.ts");

const ORG = "11111111-1111-4111-8111-111111111111";
const ASSET = "33333333-3333-4333-8333-333333333333";
const PLAN_ID = "44444444-4444-4444-8444-444444444444";
const ORDER_ID = "55555555-5555-4555-8555-555555555555";
const ROUTE = `/api/v1/organizations/${ORG}/maintenance`;
const ANA = {
  account: { id: "a-1", email: "ana@example.test" },
  organizations: [{ id: ORG, name: "Primera", role: "EncargadoMaterial" }],
};

const json = (status, body) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

/** A corrective order that is open: what "Enviar a mantención" makes. */
const OPEN = {
  id: ORDER_ID,
  kind: "corrective",
  status: "open",
  assetId: ASSET,
  assetCode: "ERA-01",
  assetName: "Equipo respirador",
  planId: null,
  planName: null,
  reason: "Pierde presión",
  doneOn: null,
  openedAt: "2026-12-06T10:00:00.000Z",
  closedAt: null,
};
const DONE = {
  ...OPEN,
  kind: "preventive",
  status: "done",
  planId: PLAN_ID,
  planName: "Prueba hidrostática",
  reason: null,
  doneOn: "2026-12-05",
  closedAt: "2026-12-06T11:00:00.000Z",
};
const CANCELLED = {
  ...OPEN,
  status: "cancelled",
  closedAt: "2026-12-06T12:00:00.000Z",
};

/** What a person typed, by field; the rest is empty. */
const typed = (fields) => (name) => fields[name] ?? "";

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

test("web orders: the address of the history is in Spanish, inside the maintenance section", async () => {
  const { inventoryPaths } = await paths();
  const all = inventoryPaths(ORG);
  assert.equal(all.orders, `/organizaciones/${ORG}/mantenciones/ordenes`);
  assert.equal(
    all.ordersOf(ASSET),
    `/organizaciones/${ORG}/mantenciones/ordenes?activo=${ASSET}`,
  );
});

test("web orders: orders are taken only when they are what they should be", async () => {
  const { readOrderPage, readOrderOf } = await orders();
  const page = (list, nextCursor = null) => ({ orders: list, nextCursor });
  assert.deepEqual(
    readOrderPage(page([OPEN, DONE, CANCELLED], "abc")),
    page([OPEN, DONE, CANCELLED], "abc"),
  );
  assert.deepEqual(readOrderPage(page([])), page([]));
  assert.deepEqual(readOrderOf({ order: DONE }), DONE);
  const broken = [
    { ...OPEN, kind: "other" },
    { ...OPEN, status: "closed" },
    { ...OPEN, id: 5 },
    { ...OPEN, assetCode: null },
    { ...OPEN, reason: null },
    { ...OPEN, openedAt: undefined },
    // A preventive order is for a plan; a corrective one has none.
    { ...DONE, planId: null },
    { ...DONE, planName: null },
    { ...OPEN, planId: PLAN_ID, planName: "Plan" },
    // What an order says of how it ended agrees with its state.
    { ...OPEN, closedAt: "2026-12-06T11:00:00.000Z" },
    { ...OPEN, doneOn: "2026-12-05" },
    { ...DONE, doneOn: null },
    { ...DONE, closedAt: null },
    { ...CANCELLED, closedAt: null },
    { ...CANCELLED, doneOn: "2026-12-05" },
  ];
  for (const order of broken) {
    assert.equal(
      readOrderPage(page([order])),
      undefined,
      JSON.stringify(order),
    );
    assert.equal(readOrderOf({ order }), undefined);
  }
  // A page says where it goes on, or that it does not.
  for (const nextCursor of [undefined, "", 5])
    assert.equal(readOrderPage({ orders: [OPEN], nextCursor }), undefined);
  assert.equal(readOrderPage({ nextCursor: null }), undefined);
  assert.equal(readOrderPage("<!doctype html>"), undefined);
  assert.equal(readOrderOf({}), undefined);
});

test("web orders: what an order is, how it ended and when it was opened are said in Spanish", async () => {
  const { orderTitle, orderDetail, orderStatusText } = await orders();
  assert.equal(orderTitle(OPEN), "Correctiva");
  assert.equal(orderTitle(DONE), "Preventiva");
  assert.equal(orderDetail(OPEN), "Pierde presión");
  assert.equal(orderDetail(DONE), "Plan: Prueba hidrostática");
  assert.equal(orderStatusText(OPEN), "Abierta");
  assert.equal(orderStatusText(DONE), "Realizada el 05-12-2026");
  assert.equal(orderStatusText(CANCELLED), "Anulada");
});

test("web orders: the history is filtered by what the address says, and nothing else", async () => {
  const { readOrderFilters, orderFiltersAddress, NO_ORDER_FILTERS } =
    await orders();
  const read = (query) => readOrderFilters(new URLSearchParams(query));
  assert.deepEqual(read(""), NO_ORDER_FILTERS);
  assert.deepEqual(read("estado=abiertas"), {
    ...NO_ORDER_FILTERS,
    status: "open",
  });
  assert.equal(read("estado=realizadas").status, "done");
  assert.equal(read("estado=anuladas").status, "cancelled");
  assert.deepEqual(read(`activo=${ASSET.toUpperCase()}`), {
    ...NO_ORDER_FILTERS,
    assetId: ASSET,
  });
  // What cannot be asked is ignored, as in the list of assets.
  assert.deepEqual(read("estado=open&activo=../due&otro=1"), NO_ORDER_FILTERS);
  assert.equal(
    orderFiltersAddress({ status: "done", assetId: ASSET }).toString(),
    `estado=realizadas&activo=${ASSET}`,
  );
  assert.equal(orderFiltersAddress(NO_ORDER_FILTERS).toString(), "");
});

test("web orders: the history is asked for a page at a time, with the filters", async (t) => {
  const asked = server(t, (route) =>
    route.includes("cursor=")
      ? json(200, { orders: [DONE], nextCursor: null })
      : json(200, { orders: [OPEN], nextCursor: "next" }),
  );
  const client = await showingAna();
  const { ordersQuery } = await store();
  const { NO_ORDER_FILTERS } = await orders();
  const query = ordersQuery(ORG, { status: "open", assetId: ASSET });
  const first = await client.fetchInfiniteQuery({ ...query, pages: 2 });
  assert.deepEqual(
    first.pages.map((page) => page.orders),
    [[OPEN], [DONE]],
  );
  assert.deepEqual(
    asked.map(({ route }) => route),
    [
      `GET ${ROUTE}/orders?status=open&assetId=${ASSET}`,
      `GET ${ROUTE}/orders?status=open&assetId=${ASSET}&cursor=next`,
    ],
  );
  // Nothing asked is not a query at all, and it is not another list's pages.
  await client.fetchInfiniteQuery({ ...ordersQuery(ORG, NO_ORDER_FILTERS) });
  assert.equal(asked.at(-1).route, `GET ${ROUTE}/orders`);
  assert.notDeepEqual(
    query.queryKey,
    ordersQuery(ORG, NO_ORDER_FILTERS).queryKey,
  );
});

test("web orders: an order is sent to maintenance with its reason", async () => {
  const { readSendForm } = await orders();
  const read = (fields) => readSendForm(typed(fields), ASSET);
  assert.deepEqual(read({ reason: " Pierde presión " }), {
    errors: {},
    body: { kind: "corrective", assetId: ASSET, reason: "Pierde presión" },
  });
  // Line breaks stay; the rest is as typed.
  assert.equal(read({ reason: "Uno\r\nDos" }).body.reason, "Uno\nDos");
  assert.deepEqual(read({}).errors, { reason: "Escriba el motivo." });
  assert.deepEqual(read({ reason: "   " }).errors, {
    reason: "Escriba el motivo.",
  });
  assert.deepEqual(read({ reason: "​" }).errors, {
    reason: "Escriba un motivo que se pueda leer.",
  });
  assert.deepEqual(read({ reason: "a\u0007b" }).errors, {
    reason: "Quite los caracteres que no se pueden guardar.",
  });
  assert.deepEqual(read({ reason: "x".repeat(501) }).errors, {
    reason: "Use hasta 500 caracteres.",
  });
  assert.deepEqual(read({ reason: "x".repeat(500) }).errors, {});
});

test("web orders: a maintenance already done sends its plan and the day", async () => {
  const { readDoneForm } = await orders();
  const where = { assetId: ASSET, today: "2026-12-06" };
  const read = (fields, incomplete = []) =>
    readDoneForm(typed(fields), new Set(incomplete), where);
  assert.deepEqual(read({ planId: PLAN_ID, doneOn: "2026-12-05" }), {
    errors: {},
    body: {
      kind: "preventive",
      assetId: ASSET,
      planId: PLAN_ID,
      doneOn: "2026-12-05",
    },
  });
  // Today is a day that has come.
  assert.deepEqual(read({ planId: PLAN_ID, doneOn: "2026-12-06" }).errors, {});
  assert.deepEqual(read({}).errors, {
    planId: "Elija el plan.",
    doneOn: "Escriba la fecha en que se hizo.",
  });
  assert.deepEqual(read({ planId: PLAN_ID, doneOn: "2026-12-07" }).errors, {
    doneOn: "La fecha no puede ser posterior a hoy.",
  });
  for (const doneOn of ["2026-02-30", "2026-12"])
    assert.deepEqual(read({ planId: PLAN_ID, doneOn }).errors, {
      doneOn: "Escriba una fecha completa.",
    });
  // A date typed only in part reads as empty to the browser.
  assert.deepEqual(read({ planId: PLAN_ID }, ["doneOn"]).errors, {
    doneOn: "Escriba una fecha completa.",
  });
});

test("web orders: an order is marked as done on the day typed", async () => {
  const { readCompletionForm } = await orders();
  const read = (fields, incomplete = []) =>
    readCompletionForm(typed(fields), new Set(incomplete), "2026-12-06");
  assert.deepEqual(read({ doneOn: "2026-12-04" }), {
    errors: {},
    body: { doneOn: "2026-12-04" },
  });
  assert.deepEqual(read({}).errors, {
    doneOn: "Escriba la fecha en que se hizo.",
  });
  assert.deepEqual(read({ doneOn: "2026-12-07" }).errors, {
    doneOn: "La fecha no puede ser posterior a hoy.",
  });
  assert.deepEqual(read({}, ["doneOn"]).errors, {
    doneOn: "Escriba una fecha completa.",
  });
});

test("web orders: what the forms send is what the API reads", async () => {
  const { readSendForm, readDoneForm, readCompletionForm } = await orders();
  const api = load("modules/mantenciones/dominio/order.ts", {
    "node:buffer": require("node:buffer"),
    "./dates": load("modules/mantenciones/dominio/dates.ts"),
  });
  const reading = { id: (value) => (typeof value === "string" ? value : null) };
  const plain = (value) => JSON.parse(JSON.stringify(value));
  const reasons = [
    "Pierde presión",
    "  con espacios  ",
    "x".repeat(500),
    "x".repeat(501),
    "​",
    "a\u0007b",
    "Uno\r\nDos",
    "😀",
  ];
  for (const reason of reasons) {
    const { errors, body } = readSendForm(typed({ reason }), ASSET);
    if (Object.keys(errors).length > 0) continue;
    const stored = api.readOrder(body, reading);
    // What the web lets through the API takes, as the web sent it.
    assert.notEqual(stored, null, JSON.stringify(reason));
    assert.equal(stored.reason, body.reason);
    assert.equal(stored.doneOn, null);
  }
  for (const doneOn of [
    "2026-12-05",
    "2026-02-30",
    "0999-01-01",
    "9999-12-31",
  ]) {
    const where = { assetId: ASSET, today: "9999-12-31" };
    const done = readDoneForm(
      typed({ planId: PLAN_ID, doneOn }),
      new Set(),
      where,
    );
    if (Object.keys(done.errors).length === 0)
      assert.equal(api.readOrder(done.body, reading)?.doneOn, doneOn);
    const completion = readCompletionForm(
      typed({ doneOn }),
      new Set(),
      where.today,
    );
    if (Object.keys(completion.errors).length === 0)
      assert.deepEqual(plain(api.readCompletion(completion.body)), { doneOn });
  }
});

test("web orders: an order is opened, completed and cancelled with the account it was typed on", async (t) => {
  const asked = server(t, (route) =>
    route.endsWith("/cancel")
      ? json(200, { order: CANCELLED })
      : route.endsWith("/complete")
        ? json(200, { order: DONE })
        : json(201, { order: OPEN }),
  );
  const client = await showingAna();
  const { openOrder, completeOrder, cancelOrder } = await store();
  const body = { kind: "corrective", assetId: ASSET, reason: "Pierde presión" };
  assert.deepEqual(
    await openOrder(client, ORG, { account: "a-1", body }),
    OPEN,
  );
  assert.deepEqual(
    await completeOrder(client, ORG, {
      account: "a-1",
      orderId: ORDER_ID,
      body: { doneOn: "2026-12-05" },
    }),
    DONE,
  );
  assert.deepEqual(
    await cancelOrder(client, ORG, { account: "a-1", orderId: ORDER_ID }),
    CANCELLED,
  );
  assert.deepEqual(
    asked.map(({ route, init }) => [route, init.body]),
    [
      [`POST ${ROUTE}/orders`, JSON.stringify(body)],
      [
        `POST ${ROUTE}/orders/${ORDER_ID}/complete`,
        JSON.stringify({ doneOn: "2026-12-05" }),
      ],
      // It takes no body.
      [`POST ${ROUTE}/orders/${ORDER_ID}/cancel`, undefined],
    ],
  );
  assert.equal(asked[0].init.headers["content-type"], "application/json");
});

test("web orders: whatever happened to a change, what the server holds now is read again", async (t) => {
  let answer = json(200, { order: CANCELLED });
  server(t, (route) =>
    route.endsWith("/due")
      ? json(200, { due: [] })
      : route.endsWith("/orders")
        ? json(200, { orders: [OPEN], nextCursor: null })
        : answer,
  );
  const client = await showingAna();
  const { ordersQuery, dueQuery, cancelOrder } = await store();
  const { NO_ORDER_FILTERS } = await orders();
  const stale = () =>
    [ordersQuery(ORG, NO_ORDER_FILTERS), dueQuery(ORG)].map(
      ({ queryKey }) => client.getQueryState(queryKey)?.isInvalidated,
    );
  const read = async () => {
    await client.fetchInfiniteQuery(ordersQuery(ORG, NO_ORDER_FILTERS));
    await client.fetchQuery(dueQuery(ORG));
  };
  await read();
  assert.deepEqual(stale(), [false, false]);
  await cancelOrder(client, ORG, { account: "a-1", orderId: ORDER_ID });
  assert.deepEqual(stale(), [true, true]);
  // A refusal says nothing of what the server holds now: it is read again too.
  await read();
  answer = json(409, { message: "The order is already closed" });
  await assert.rejects(
    cancelOrder(client, ORG, { account: "a-1", orderId: ORDER_ID }),
  );
  assert.deepEqual(stale(), [true, true]);
});

test("web orders: a change made on another account sends nothing", async (t) => {
  const asked = server(t, () => json(200, { order: OPEN }));
  const client = await showingAna();
  const { openOrder, completeOrder, cancelOrder } = await store();
  const { NotSent } = await session();
  const refused = (error) => error instanceof NotSent;
  await assert.rejects(
    openOrder(client, ORG, { account: "other", body: {} }),
    refused,
  );
  await assert.rejects(
    completeOrder(client, ORG, {
      account: "other",
      orderId: ORDER_ID,
      body: {},
    }),
    refused,
  );
  await assert.rejects(
    cancelOrder(client, ORG, { account: "other", orderId: ORDER_ID }),
    refused,
  );
  assert.equal(asked.length, 0);
});

test("web orders: a change that was not understood is not taken for made", async (t) => {
  server(t, () => json(200, { order: { ...OPEN, status: "closed" } }));
  const client = await showingAna();
  const { openOrder, cancelOrder } = await store();
  const { ApiError } = await http();
  const unreadable = (error) =>
    error instanceof ApiError && error.status === 200;
  await assert.rejects(
    openOrder(client, ORG, { account: "a-1", body: {} }),
    unreadable,
  );
  await assert.rejects(
    cancelOrder(client, ORG, { account: "a-1", orderId: ORDER_ID }),
    unreadable,
  );
});

test("web orders: a refused order says why, and a doubtful one says it may have been made", async () => {
  const { orderProblem } = await messages();
  const { ApiError } = await http();
  const refusal = (status, reason, action = "open") =>
    orderProblem(new ApiError(status, reason), action).message;
  assert.match(refusal(400), /no aceptó los datos/);
  assert.match(refusal(403), /no tiene permiso/);
  assert.match(
    refusal(404, undefined, "open"),
    /activo o el plan ya no existe/,
  );
  assert.match(refusal(404, undefined, "complete"), /la orden ya no existe/);
  assert.match(refusal(404, undefined, "cancel"), /la orden ya no existe/);
  assert.match(
    refusal(409, "A decommissioned asset has no maintenance"),
    /dado de baja/,
  );
  assert.match(refusal(409, "An archived plan takes no orders"), /archivado/);
  assert.match(refusal(409, "The plan does not cover the asset"), /no cubre/);
  assert.match(
    refusal(409, "The order is already closed", "complete"),
    /ya estaba cerrada/,
  );
  assert.match(
    refusal(409, "The order is already closed", "cancel"),
    /ya estaba cerrada/,
  );
  assert.match(refusal(409, "Something else"), /Actualice la página/);
  // A maintenance recorded as already done is not an order opened.
  assert.match(
    refusal(409, "An archived plan takes no orders", "record"),
    /^No se registró la mantención: el plan está archivado/,
  );
  assert.match(
    refusal(404, undefined, "record"),
    /activo o el plan ya no existe/,
  );
  assert.match(refusal(null, undefined, "record"), /se registró la mantención/);
  // The messages say what it was that may have been made.
  assert.match(refusal(null, undefined, "open"), /se abrió la orden/);
  assert.match(refusal(502, undefined, "complete"), /se marcó como realizada/);
  assert.match(refusal(200, undefined, "cancel"), /se anuló/);
  assert.match(refusal(500), /No se pudo/);
  // Every message is for a person: none carries what the API said.
  for (const status of [400, 403, 404, 409, 500])
    assert.doesNotMatch(refusal(status, "An archived plan"), /plan takes/);
});

test("web orders: the reasons the web recognizes are the API's", async () => {
  const { ORDER_REASONS } = await messages();
  const { REFUSALS } = load("modules/mantenciones/aplicacion/refusals.ts", {
    "../../../common/organization-scope": {},
    "../dominio/order": {},
    "../dominio/inspection": {},
  });
  assert.deepEqual(ORDER_REASONS, {
    decommissioned: REFUSALS.ASSET_DECOMMISSIONED.message,
    archived: REFUSALS.PLAN_ARCHIVED.message,
    notCovered: REFUSALS.NOT_COVERED.message,
    closed: REFUSALS.ORDER_CLOSED.message,
  });
});
