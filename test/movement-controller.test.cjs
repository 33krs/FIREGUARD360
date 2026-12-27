const test = require("node:test");
const assert = require("node:assert/strict");
const { load, plain } = require("../scripts/fixtures/inventory-load.cjs");
const nest = require("../apps/api/node_modules/@nestjs/common");

const ORIGIN = "https://app.example.test";
const JSON_TYPE = "application/json; charset=utf-8";
const ID = "6f1c2c1e-3f0a-4c55-9a3e-0c9a4a1d2b7e";
const PERSON = "0b6ac1c5-34d2-4a2c-8f1e-3a1d5b5c9e11";

const jsonRequest = load("common/json-request.ts", {
  "@nestjs/common": nest,
  "./login-origin": { isTrustedLoginOrigin: (origin) => origin === ORIGIN },
});
const { canonicalOrganizationId } = load("common/organization-scope.ts", {
  "../generated/prisma/client": { Prisma: {} },
});

class NotAMovementRecorder extends Error {}
class NotAnAdministrator extends Error {}
class PersonStillHolds extends Error {}
class PersonStillLinked extends Error {}
class PersonNotFound extends Error {}
class PlaceNotFound extends Error {}
class AssetNotFound extends Error {}
class ContainerNotFound extends Error {}
class InvalidAsset extends Error {}
class NotACart extends Error {
  constructor() {
    super("NotACart");
  }
}
class NotContainable extends Error {
  constructor() {
    super("NotContainable");
  }
}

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

const movement = { id: "m1", kind: "assignment" };

/** Application functions that record their input and fail on request. */
function movements() {
  const calls = [];
  const state = { failure: undefined, recorded: true };
  const module = {
    recordMovement: async (_db, input) => {
      if (state.failure) throw state.failure;
      calls.push(["recordMovement", plain(input)]);
      return { movement, recorded: state.recorded };
    },
    listMovements: async (_db, ...inputs) => {
      if (state.failure) throw state.failure;
      calls.push(["listMovements", ...inputs]);
      return { holder: null, movements: [movement] };
    },
    listHoldings: async (_db, ...inputs) => {
      if (state.failure) throw state.failure;
      calls.push(["listHoldings", ...inputs]);
      return [{ assetId: ID }];
    },
  };
  for (const name of ["InvalidMovement", "MovementRefused", "OperationReused"])
    module[name] = class extends Error {
      constructor() {
        super(name);
      }
    };
  const discrepancies = load("modules/discrepancias/dominio/discrepancy.ts");
  const loaded = load("modules/movimientos/http/movement-controller.ts", {
    "../../discrepancias": {
      ...discrepancies,
      ...load("modules/discrepancias/http/kept.ts", { "@nestjs/common": nest }),
    },
    "@nestjs/common": nest,
    "../../identidad": identidad,
    "../../inventario": {
      AssetNotFound,
      ContainerNotFound,
      InvalidAsset,
      NotACart,
      NotContainable,
    },
    "../../organizaciones": {
      NotAMovementRecorder,
      NotAnAdministrator,
      PersonNotFound,
      PersonStillHolds,
      PersonStillLinked,
      PlaceNotFound,
    },
    "../aplicacion/person-erasure": {},
    "../../../common/json-request": jsonRequest,
    "../../../common/organization-scope": { canonicalOrganizationId },
    "../aplicacion/movements": module,
  });
  return {
    controller: new loaded.MovementController({}),
    holdings: new loaded.HoldingController({}),
    module,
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
const answer = () => {
  const response = {
    code: undefined,
    status: (code) => (response.code = code),
  };
  return response;
};
const body = { operationId: ID, kind: "assignment", personId: PERSON };

test("a movement is recorded for the organization the guard allowed, by the account of the session", async () => {
  const { controller, calls } = movements();
  const response = answer();
  assert.deepEqual(
    plain(
      await controller.record(
        ID.toUpperCase(),
        { ...body, organizationId: "other", actorAccountId: "other" },
        request,
        JSON_TYPE,
        ORIGIN,
        response,
      ),
    ),
    { movement },
  );
  // The route and the session say who and what; the body only says how.
  assert.deepEqual(calls, [
    [
      "recordMovement",
      {
        ...who,
        assetId: ID,
        fields: { ...body, organizationId: "other", actorAccountId: "other" },
      },
    ],
  ]);
  // The default answer of a new thing, 201, is left alone.
  assert.equal(response.code, undefined);
});

test("a retry answers 200 with the movement already recorded", async () => {
  const { controller, state } = movements();
  state.recorded = false;
  const response = answer();
  assert.deepEqual(
    plain(
      await controller.record(ID, body, request, JSON_TYPE, ORIGIN, response),
    ),
    { movement },
  );
  assert.equal(response.code, 200);
});

test("recording a movement checks the request before using it", async () => {
  const { controller, calls } = movements();
  const send = (data, ...rest) =>
    controller.record(ID, data, ...rest, answer());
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
  // What names no asset is not found.
  await assert.rejects(
    controller.record("nope", body, request, JSON_TYPE, ORIGIN, answer()),
    status(404),
  );
  assert.deepEqual(calls, []);
});

test("the app records a handover and a return without the web's origin, and no other movement", async () => {
  const { controller, calls } = movements();
  const send = (data, origin, authorization = "Bearer app.token") =>
    controller.record(
      ID,
      data,
      request,
      JSON_TYPE,
      origin,
      answer(),
      authorization,
    );
  assert.equal(Reflect.getMetadata("app-may-change", controller.record), true);
  await send(body);
  await send({ operationId: ID, kind: "return" });
  assert.equal(calls.length, 2);
  // Moving things stays on the web, and so does what does not say what it is.
  for (const data of [
    { operationId: ID, kind: "transfer", placeId: ID },
    { operationId: ID, kind: "Transfer", placeId: ID },
    { operationId: ID },
  ])
    await assert.rejects(
      send(data, ORIGIN),
      status(403, "The app does not record this movement"),
    );
  // Another scheme, such as one a proxy asks for, is still the web.
  await assert.rejects(
    send(body, undefined, "Basic dXNlcjpwYXNz"),
    status(403),
  );
  assert.equal(calls.length, 2);
  await send({ operationId: ID, kind: "transfer", placeId: ID }, ORIGIN, null);
  assert.equal(calls.length, 3);
});

test("the history and the holdings are read for the organization the guard allowed, and not cached", async () => {
  const { controller, holdings, calls } = movements();
  assert.deepEqual(plain(await controller.list(ID.toUpperCase(), request)), {
    holder: null,
    movements: [movement],
  });
  assert.deepEqual(plain(await holdings.list(PERSON.toUpperCase(), request)), {
    holdings: [{ assetId: ID }],
  });
  assert.deepEqual(calls, [
    ["listMovements", "org-1", ID],
    ["listHoldings", "org-1", PERSON],
  ]);
  for (const handler of [controller.list, holdings.list])
    assert.deepEqual(plain(Reflect.getMetadata("__headers__", handler)), [
      { name: "Cache-Control", value: "no-store" },
    ]);
  await assert.rejects(controller.list(ID, {}), status(403));
  await assert.rejects(holdings.list(PERSON, {}), status(403));
  await assert.rejects(controller.list("nope", request), status(404));
  await assert.rejects(holdings.list("nope", request), status(404));
});

test("recording takes its own permission, and reading takes read", () => {
  const { controller, holdings } = movements();
  assert.equal(
    Reflect.getMetadata("permission", controller.record),
    "movement:record",
  );
  assert.equal(Reflect.getMetadata("permission", controller.list), "read");
  assert.equal(Reflect.getMetadata("permission", holdings.list), "read");
});

test("movement refusals become 400, 403, 404 and 409", async () => {
  const { controller, holdings, module, state } = movements();
  const record = () =>
    controller.record(ID, body, request, JSON_TYPE, ORIGIN, answer());
  const history = () => controller.list(ID, request);
  const attempts = (list) => (failure, expected, message) => {
    state.failure = failure;
    return Promise.all(
      list.map((attempt) =>
        assert.rejects(attempt(), status(expected, message)),
      ),
    );
  };
  const onRecord = attempts([record]);
  await onRecord(new module.InvalidMovement(), 400, "Invalid request");
  await onRecord(new InvalidAsset(), 400, "Invalid request");
  await onRecord(new NotAMovementRecorder(), 403, "Forbidden");
  for (const missing of [
    new AssetNotFound(),
    new PersonNotFound(),
    new PlaceNotFound(),
    new ContainerNotFound(),
  ])
    await onRecord(missing, 404, "Not Found");
  // The rules of the movements, of the retries and of the carts say why.
  for (const name of ["MovementRefused", "OperationReused"])
    await onRecord(new module[name](), 409, name);
  for (const conflict of [new NotACart(), new NotContainable()])
    await onRecord(conflict, 409, conflict.message);
  state.failure = new Error("database down");
  await assert.rejects(record(), (error) => error === state.failure);
  // Reading: only what is not found.
  const onHistory = attempts([history]);
  await onHistory(new AssetNotFound(), 404, "Not Found");
  state.failure = new PersonNotFound();
  await assert.rejects(
    holdings.list(PERSON, request),
    status(404, "Not Found"),
  );
  state.failure = new Error("database down");
  await assert.rejects(history(), (error) => error === state.failure);
});
