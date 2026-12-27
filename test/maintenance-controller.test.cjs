const test = require("node:test");
const assert = require("node:assert/strict");
const { load, plain } = require("../scripts/fixtures/inventory-load.cjs");
const nest = require("../apps/api/node_modules/@nestjs/common");

const MODULE = "modules/mantenciones";
const ORIGIN = "https://app.example.test";
const JSON_TYPE = "application/json; charset=utf-8";
const ID = "6f1c2c1e-3f0a-4c55-9a3e-0c9a4a1d2b7e";

const jsonRequest = load("common/json-request.ts", {
  "@nestjs/common": nest,
  "./login-origin": { isTrustedLoginOrigin: (origin) => origin === ORIGIN },
});
const { canonicalOrganizationId } = load("common/organization-scope.ts", {
  "../generated/prisma/client": { Prisma: {} },
});
const refusals = load(`${MODULE}/aplicacion/refusals.ts`);

class NotAMaintenanceManager extends Error {}
class NotAnInspector extends Error {}

const SESSION_ACCOUNT = Symbol("session");
const REQUEST_ORGANIZATION = Symbol("organization");
const request = {
  [SESSION_ACCOUNT]: "account-1",
  [REQUEST_ORGANIZATION]: "org-1",
};
const identidad = {
  ...load("modules/identidad/http/bearer-token.ts"),
  AppMayChange: () => (_target, _name, descriptor) => {
    Reflect.defineMetadata("app-may-change", true, descriptor.value);
  },
  SESSION_ACCOUNT,
  REQUEST_ORGANIZATION,
  RequirePermission: (permission) => (_target, _name, descriptor) => {
    Reflect.defineMetadata("permission", permission, descriptor.value);
  },
};

const httpRefusals = load(`${MODULE}/http/refusals.ts`, {
  "../../discrepancias": {
    ...load("modules/discrepancias/dominio/discrepancy.ts"),
    ...load("modules/discrepancias/http/kept.ts", { "@nestjs/common": nest }),
  },
  "@nestjs/common": nest,
  "../../identidad": identidad,
  "../../organizaciones": { NotAMaintenanceManager, NotAnInspector },
  "../../../common/organization-scope": { canonicalOrganizationId },
  "../aplicacion/refusals": refusals,
});

const plan = { id: "p1", name: "Plan" };
const order = { id: "o1", status: "open" };
const checklist = { categoryId: "c1", version: 1, items: [] };
const inspection = { id: "i1", outcome: "APROBADA" };

/** Application functions that record their input and fail on request. */
function application() {
  const calls = [];
  const state = { failure: undefined };
  const answer =
    (name, value) =>
    async (_db, ...inputs) => {
      if (state.failure) throw state.failure;
      calls.push([name, ...plain(inputs)]);
      return value;
    };
  const plans = {
    createPlan: answer("createPlan", plan),
    updatePlan: answer("updatePlan", plan),
    listPlans: answer("listPlans", [plan]),
    readPlan: answer("readPlan", plan),
  };
  const due = { listDue: answer("listDue", [{ planId: "p1" }]) };
  const orders = {
    createOrder: answer("createOrder", order),
    completeOrder: answer("completeOrder", order),
    cancelOrder: answer("cancelOrder", order),
    listOrders: answer("listOrders", { orders: [order], nextCursor: null }),
    readOrder: answer("readOrder", order),
  };
  const checklists = {
    getChecklist: answer("getChecklist", checklist),
    replaceChecklist: answer("replaceChecklist", checklist),
  };
  const inspections = {
    recordInspection: answer("recordInspection", inspection),
    listInspections: answer("listInspections", {
      inspections: [inspection],
      nextCursor: null,
    }),
    readInspection: answer("readInspection", inspection),
  };
  const common = {
    "@nestjs/common": nest,
    "../../identidad": identidad,
    "../../../common/json-request": jsonRequest,
    "./refusals": httpRefusals,
  };
  const loaded = load(`${MODULE}/http/plan-controller.ts`, {
    ...common,
    "../aplicacion/plans": plans,
  });
  const dueLoaded = load(`${MODULE}/http/due-controller.ts`, {
    ...common,
    "../aplicacion/due": due,
  });
  const ordersLoaded = load(`${MODULE}/http/order-controller.ts`, {
    ...common,
    "../aplicacion/orders": orders,
  });
  const checklistsLoaded = load(`${MODULE}/http/checklist-controller.ts`, {
    ...common,
    "../aplicacion/checklists": checklists,
  });
  const inspectionsLoaded = load(`${MODULE}/http/inspection-controller.ts`, {
    ...common,
    "../aplicacion/inspections": inspections,
  });
  return {
    checklists: new checklistsLoaded.ChecklistController({}),
    inspections: new inspectionsLoaded.InspectionController({}),
    orders: new ordersLoaded.OrderController({}),
    plans: new loaded.PlanController({}),
    due: new dueLoaded.DueController({}),
    calls,
    state,
  };
}

const status = (expected, message) => (error) => {
  assert.equal(error.getStatus(), expected, error.message);
  if (message) assert.equal(error.message, message);
  return true;
};
const who = { organizationId: "org-1", actorAccountId: "account-1" };
const body = { name: "Plan", categoryId: ID, intervalMonths: 6 };

test("S1: a plan is made for the organization the guard allowed, by the account of the session", async () => {
  const { plans, calls } = application();
  assert.deepEqual(
    plain(
      await plans.create(
        { ...body, organizationId: "other", actorAccountId: "other" },
        request,
        JSON_TYPE,
        ORIGIN,
      ),
    ),
    { plan },
  );
  // The route and the session say who and where; the body only says what.
  assert.deepEqual(calls, [
    [
      "createPlan",
      {
        ...who,
        fields: { ...body, organizationId: "other", actorAccountId: "other" },
      },
    ],
  ]);
  // The default answer of a new thing, 201, is left alone.
  assert.equal(Reflect.getMetadata("__httpCode__", plans.create), undefined);
});

test("S1: a plan changes with the identifier of the route, and answers 200", async () => {
  const { plans, calls } = application();
  assert.deepEqual(
    plain(
      await plans.update(ID.toUpperCase(), body, request, JSON_TYPE, ORIGIN),
    ),
    { plan },
  );
  assert.deepEqual(calls, [
    ["updatePlan", { ...who, planId: ID, fields: body }],
  ]);
  assert.equal(Reflect.getMetadata("__httpCode__", plans.update), 200);
});

test("S1: changing a plan checks the request before using it", async () => {
  const { plans, calls } = application();
  const create = (...inputs) => plans.create(...inputs);
  const update = (...inputs) => plans.update(ID, ...inputs);
  for (const send of [create, update]) {
    for (const origin of [undefined, "https://evil.test"])
      await assert.rejects(send(body, request, JSON_TYPE, origin), status(403));
    for (const type of [undefined, "text/plain"])
      await assert.rejects(send(body, request, type, ORIGIN), status(415));
    for (const data of [undefined, "text", null])
      await assert.rejects(
        send(data, request, JSON_TYPE, ORIGIN),
        status(400, "Invalid request"),
      );
    await assert.rejects(send(body, {}, JSON_TYPE, ORIGIN), status(403));
  }
  await assert.rejects(
    plans.update("nope", body, request, JSON_TYPE, ORIGIN),
    status(404),
  );
  assert.deepEqual(calls, []);
});

test("S1: the plans are read for the organization the guard allowed, and not cached", async () => {
  const { plans, calls } = application();
  assert.deepEqual(plain(await plans.list(request)), { plans: [plan] });
  assert.deepEqual(plain(await plans.read(ID.toUpperCase(), request)), {
    plan,
  });
  assert.deepEqual(calls, [
    ["listPlans", "org-1"],
    ["readPlan", "org-1", ID],
  ]);
  for (const handler of [plans.list, plans.read])
    assert.deepEqual(plain(Reflect.getMetadata("__headers__", handler)), [
      { name: "Cache-Control", value: "no-store" },
    ]);
  await assert.rejects(plans.list({}), status(403));
  await assert.rejects(plans.read(ID, {}), status(403));
  await assert.rejects(plans.read("nope", request), status(404));
});

test("S7.3: what is due is read for the organization the guard allowed, and not cached", async () => {
  const { due, calls } = application();
  assert.deepEqual(plain(await due.list(request)), {
    due: [{ planId: "p1" }],
  });
  assert.deepEqual(calls, [["listDue", "org-1"]]);
  assert.deepEqual(plain(Reflect.getMetadata("__headers__", due.list)), [
    { name: "Cache-Control", value: "no-store" },
  ]);
  await assert.rejects(due.list({}), status(403));
});

test("S2: an order is opened for the organization the guard allowed, by the account of the session", async () => {
  const { orders, calls } = application();
  const fields = { kind: "corrective", assetId: ID, reason: "Pierde presión" };
  assert.deepEqual(
    plain(
      await orders.create(
        { ...fields, organizationId: "other", actorAccountId: "other" },
        request,
        JSON_TYPE,
        ORIGIN,
      ),
    ),
    { order },
  );
  assert.deepEqual(calls, [
    [
      "createOrder",
      {
        ...who,
        fields: { ...fields, organizationId: "other", actorAccountId: "other" },
      },
    ],
  ]);
  assert.equal(Reflect.getMetadata("__httpCode__", orders.create), undefined);
});

test("S2: an order is carried out with the identifier of the route, and answers 200", async () => {
  const { orders, calls } = application();
  assert.deepEqual(
    plain(
      await orders.complete(
        ID.toUpperCase(),
        { doneOn: "2026-12-01" },
        request,
        JSON_TYPE,
        ORIGIN,
      ),
    ),
    { order },
  );
  assert.deepEqual(calls, [
    [
      "completeOrder",
      { ...who, orderId: ID, fields: { doneOn: "2026-12-01" } },
    ],
  ]);
  assert.equal(Reflect.getMetadata("__httpCode__", orders.complete), 200);
});

test("S2: an order is cancelled with no body, and answers 200", async () => {
  const { orders, calls } = application();
  assert.deepEqual(
    plain(await orders.cancel(ID.toUpperCase(), request, ORIGIN)),
    { order },
  );
  assert.deepEqual(calls, [["cancelOrder", { ...who, orderId: ID }]]);
  assert.equal(Reflect.getMetadata("__httpCode__", orders.cancel), 200);
});

test("S2: changing an order checks the request before using it", async () => {
  const { orders, calls } = application();
  const fields = { kind: "corrective", assetId: ID, reason: "x" };
  const create = (...inputs) => orders.create(...inputs);
  const complete = (...inputs) => orders.complete(ID, ...inputs);
  for (const send of [create, complete]) {
    for (const origin of [undefined, "https://evil.test"])
      await assert.rejects(
        send(fields, request, JSON_TYPE, origin),
        status(403),
      );
    for (const type of [undefined, "text/plain"])
      await assert.rejects(send(fields, request, type, ORIGIN), status(415));
    for (const data of [undefined, "text", null])
      await assert.rejects(
        send(data, request, JSON_TYPE, ORIGIN),
        status(400, "Invalid request"),
      );
    await assert.rejects(send(fields, {}, JSON_TYPE, ORIGIN), status(403));
  }
  for (const origin of [undefined, "https://evil.test"])
    await assert.rejects(orders.cancel(ID, request, origin), status(403));
  await assert.rejects(orders.cancel(ID, {}, ORIGIN), status(403));
  for (const nameless of ["nope", ""]) {
    await assert.rejects(
      orders.complete(nameless, {}, request, JSON_TYPE, ORIGIN),
      status(404),
    );
    await assert.rejects(orders.cancel(nameless, request, ORIGIN), status(404));
  }
  assert.deepEqual(calls, []);
});

test("S2: the orders are read for the organization the guard allowed, and not cached", async () => {
  const { orders, calls } = application();
  const query = { status: "open", assetId: ID };
  assert.deepEqual(plain(await orders.list(request, query)), {
    orders: [order],
    nextCursor: null,
  });
  assert.deepEqual(plain(await orders.read(ID.toUpperCase(), request)), {
    order,
  });
  assert.deepEqual(calls, [
    ["listOrders", "org-1", query],
    ["readOrder", "org-1", ID],
  ]);
  for (const handler of [orders.list, orders.read])
    assert.deepEqual(plain(Reflect.getMetadata("__headers__", handler)), [
      { name: "Cache-Control", value: "no-store" },
    ]);
  await assert.rejects(orders.list({}, query), status(403));
  await assert.rejects(orders.read(ID, {}), status(403));
  await assert.rejects(orders.read("nope", request), status(404));
});

test("S8: managing takes maintenance:manage, and reading takes read", () => {
  const { plans, due, orders, checklists, inspections } = application();
  for (const handler of [
    plans.create,
    plans.update,
    orders.create,
    orders.complete,
    orders.cancel,
    checklists.replace,
  ])
    assert.equal(
      Reflect.getMetadata("permission", handler),
      "maintenance:manage",
    );
  for (const handler of [
    plans.list,
    plans.read,
    due.list,
    orders.list,
    orders.read,
    checklists.read,
    inspections.list,
    inspections.read,
  ])
    assert.equal(Reflect.getMetadata("permission", handler), "read");
  // An operator inspects without managing maintenance.
  assert.equal(
    Reflect.getMetadata("permission", inspections.record),
    "inspection:record",
  );
});

test("S3: a checklist is set for the category of the route, by the account of the session, and answers 200", async () => {
  const { checklists, calls } = application();
  const fields = { items: [{ text: "Presión", critical: true }] };
  assert.deepEqual(
    plain(
      await checklists.replace(
        ID.toUpperCase(),
        { ...fields, organizationId: "other" },
        request,
        JSON_TYPE,
        ORIGIN,
      ),
    ),
    { checklist },
  );
  assert.deepEqual(calls, [
    [
      "replaceChecklist",
      {
        ...who,
        categoryId: ID,
        fields: { ...fields, organizationId: "other" },
      },
    ],
  ]);
  assert.equal(Reflect.getMetadata("__httpCode__", checklists.replace), 200);
  // It checks the request before using it.
  const bad = (type, origin, data, target = ID, from = request) =>
    checklists.replace(target, data, from, type, origin);
  await assert.rejects(bad(JSON_TYPE, undefined, fields), status(403));
  await assert.rejects(
    bad(JSON_TYPE, "https://evil.test", fields),
    status(403),
  );
  await assert.rejects(bad("text/plain", ORIGIN, fields), status(415));
  await assert.rejects(
    bad(JSON_TYPE, ORIGIN, "text"),
    status(400, "Invalid request"),
  );
  await assert.rejects(bad(JSON_TYPE, ORIGIN, fields, ID, {}), status(403));
  await assert.rejects(bad(JSON_TYPE, ORIGIN, fields, "nope"), status(404));
  assert.equal(calls.length, 1);
});

test("S3: a checklist is read for the organization the guard allowed, and not cached", async () => {
  const { checklists, calls } = application();
  assert.deepEqual(plain(await checklists.read(ID.toUpperCase(), request)), {
    checklist,
  });
  assert.deepEqual(calls, [["getChecklist", "org-1", ID]]);
  assert.deepEqual(plain(Reflect.getMetadata("__headers__", checklists.read)), [
    { name: "Cache-Control", value: "no-store" },
  ]);
  await assert.rejects(checklists.read(ID, {}), status(403));
  await assert.rejects(checklists.read("nope", request), status(404));
});

test("S7.4, S7.5: an inspection is signed by the account of the session, for the organization the guard allowed", async () => {
  const { inspections, calls } = application();
  const fields = { operationId: ID, assetId: ID, version: 1, results: [] };
  assert.deepEqual(
    plain(
      await inspections.record(
        { ...fields, actorAccountId: "other", inspectorRole: "Administrador" },
        request,
        JSON_TYPE,
        ORIGIN,
      ),
    ),
    { inspection },
  );
  assert.deepEqual(calls, [
    [
      "recordInspection",
      {
        ...who,
        fields: {
          ...fields,
          actorAccountId: "other",
          inspectorRole: "Administrador",
        },
      },
    ],
  ]);
  // The default answer of a new thing, 201, is left alone.
  assert.equal(
    Reflect.getMetadata("__httpCode__", inspections.record),
    undefined,
  );
  for (const origin of [undefined, "https://evil.test"])
    await assert.rejects(
      inspections.record(fields, request, JSON_TYPE, origin),
      status(403),
    );
  await assert.rejects(
    inspections.record(fields, request, "text/plain", ORIGIN),
    status(415),
  );
  await assert.rejects(
    inspections.record(null, request, JSON_TYPE, ORIGIN),
    status(400, "Invalid request"),
  );
  await assert.rejects(
    inspections.record(fields, {}, JSON_TYPE, ORIGIN),
    status(403),
  );
  assert.equal(calls.length, 1);
});

test("the app signs an inspection with its token, without the web's origin", async () => {
  const { inspections, calls } = application();
  const fields = { operationId: ID, assetId: ID, version: 1, results: [] };
  const send = (authorization) =>
    inspections.record(fields, request, JSON_TYPE, undefined, authorization);
  assert.equal(Reflect.getMetadata("app-may-change", inspections.record), true);
  assert.deepEqual(plain(await send("Bearer app.token")), { inspection });
  // Another scheme, such as one a proxy asks for, is still the web.
  await assert.rejects(send("Basic dXNlcjpwYXNz"), status(403));
  assert.equal(calls.length, 1);
});

test("S7.4: the inspections are read for the organization the guard allowed, and not cached", async () => {
  const { inspections, calls } = application();
  const query = { assetId: ID };
  assert.deepEqual(plain(await inspections.list(request, query)), {
    inspections: [inspection],
    nextCursor: null,
  });
  assert.deepEqual(plain(await inspections.read(ID.toUpperCase(), request)), {
    inspection,
  });
  assert.deepEqual(calls, [
    ["listInspections", "org-1", query],
    ["readInspection", "org-1", ID],
  ]);
  for (const handler of [inspections.list, inspections.read])
    assert.deepEqual(plain(Reflect.getMetadata("__headers__", handler)), [
      { name: "Cache-Control", value: "no-store" },
    ]);
  await assert.rejects(inspections.list({}, {}), status(403));
  await assert.rejects(inspections.read(ID, {}), status(403));
  await assert.rejects(inspections.read("nope", request), status(404));
});

test("maintenance refusals become 400, 403, 404 and 409 with the reason", async () => {
  const { plans, state } = application();
  const create = () => plans.create(body, request, JSON_TYPE, ORIGIN);
  const read = () => plans.read(ID, request);
  const fails = (failure, expected, message) => {
    state.failure = failure;
    return assert.rejects(create(), status(expected, message));
  };
  await fails(new refusals.InvalidMaintenance(), 400, "Invalid request");
  await fails(new NotAMaintenanceManager(), 403, "Forbidden");
  await fails(new NotAnInspector(), 403, "Forbidden");
  for (const missing of [
    new refusals.PlanNotFound(),
    new refusals.InspectionNotFound(),
    new refusals.OrderNotFound(),
    new refusals.MaintenanceAssetNotFound(),
    new refusals.MaintenanceCategoryNotFound(),
  ])
    await fails(missing, 404, "Not Found");
  // A rule of maintenance says why, in words and as a reason to act on.
  for (const refusal of Object.values(refusals.REFUSALS)) {
    state.failure = new refusals.MaintenanceRefused(refusal);
    await assert.rejects(create(), (error) => {
      assert.equal(error.getStatus(), 409);
      assert.deepEqual(plain(error.getResponse()), {
        message: refusal.message,
        reason: refusal.reason,
      });
      return true;
    });
  }
  state.failure = new PlanFailure("database down");
  await assert.rejects(read(), (error) => error === state.failure);
});

class PlanFailure extends Error {}
