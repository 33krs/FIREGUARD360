const test = require("node:test");
const assert = require("node:assert/strict");
const { load, plain } = require("../scripts/fixtures/inventory-load.cjs");
const nest = require("../apps/api/node_modules/@nestjs/common");

const ORIGIN = "https://app.example.test";
const JSON_TYPE = "application/json; charset=utf-8";
const ID = "6f1c2c1e-3f0a-4c55-9a3e-0c9a4a1d2b7e";
const MEMBER = "0b6ac1c5-34d2-4a2c-8f1e-3a1d5b5c9e11";

const jsonRequest = load("common/json-request.ts", {
  "@nestjs/common": nest,
  "./login-origin": { isTrustedLoginOrigin: (origin) => origin === ORIGIN },
});
const { canonicalOrganizationId } = load("common/organization-scope.ts", {
  "../generated/prisma/client": { Prisma: {} },
});

class NotAnInventoryManager extends Error {}

const SESSION_ACCOUNT = Symbol("session");
const REQUEST_ORGANIZATION = Symbol("organization");
const request = {
  [SESSION_ACCOUNT]: "account-1",
  [REQUEST_ORGANIZATION]: "org-1",
};
const identidad = {
  SESSION_ACCOUNT,
  REQUEST_ORGANIZATION,
  RequirePermission: () => () => {},
};

const ERRORS = [
  "InvalidPerson",
  "PersonNotFound",
  "LinkedMemberNotFound",
  "PersonRutTaken",
  "MemberAlreadyLinked",
  "PersonErased",
];

/** Application functions that record their input and fail on request. */
function people() {
  const person = {
    id: ID,
    name: "Ana Rojas",
    rut: "12345678-5",
    active: true,
    userId: null,
  };
  const calls = [];
  const state = { failure: undefined };
  const module = {};
  for (const [name, result] of Object.entries({
    listPeople: [person],
    createPerson: person,
    updatePerson: person,
  }))
    module[name] = async (_db, ...inputs) => {
      if (state.failure) throw state.failure;
      calls.push([name, ...plain(inputs)]);
      return result;
    };
  for (const name of ERRORS)
    module[name] = class extends Error {
      constructor() {
        super(name);
      }
    };
  const { PersonController } = load(
    "modules/organizaciones/http/person-controller.ts",
    {
      "@nestjs/common": nest,
      "../../identidad": identidad,
      "../../../common/json-request": jsonRequest,
      "../../../common/organization-scope": { canonicalOrganizationId },
      "../aplicacion/inventory-manager": { NotAnInventoryManager },
      "../aplicacion/people": module,
    },
  );
  return {
    controller: new PersonController({}),
    person,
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

async function refusesUntrusted(send, calls) {
  for (const origin of [undefined, "https://evil.test"])
    await assert.rejects(send({}, request, JSON_TYPE, origin), status(403));
  for (const type of [undefined, "text/plain"])
    await assert.rejects(send({}, request, type, ORIGIN), status(415));
  for (const body of [undefined, "text", null])
    await assert.rejects(
      send(body, request, JSON_TYPE, ORIGIN),
      status(400, "Invalid request"),
    );
  await assert.rejects(send({}, {}, JSON_TYPE, ORIGIN), status(403));
  assert.deepEqual(calls, []);
}

const who = { organizationId: "org-1", actorAccountId: "account-1" };

test("the registry is read for the organization the guard allowed, and not cached", async () => {
  const { controller, person, calls } = people();
  assert.deepEqual(plain(await controller.list(request)), {
    people: [person],
  });
  assert.deepEqual(calls, [["listPeople", "org-1"]]);
  await assert.rejects(controller.list({}), status(403));
  // Names and RUTs are personal data.
  assert.deepEqual(plain(Reflect.getMetadata("__headers__", controller.list)), [
    { name: "Cache-Control", value: "no-store" },
  ]);
});

test("creating a person takes a name, a RUT and a member if any", async () => {
  const { controller, person, calls } = people();
  const send = (body, ...rest) => controller.create(body, ...rest);
  await refusesUntrusted(send, calls);
  for (const body of [
    {},
    { name: "Ana" },
    { rut: "12345678-5" },
    { name: 3, rut: "12345678-5" },
    { name: "Ana", rut: 12345678 },
    { name: "Ana", rut: "12345678-5", userId: "nope" },
    { name: "Ana", rut: "12345678-5", userId: 3 },
    { name: "Ana", rut: "12345678-5", userId: "" },
  ])
    await assert.rejects(
      send(body, request, JSON_TYPE, ORIGIN),
      status(400, "Invalid request"),
      JSON.stringify(body),
    );
  assert.deepEqual(calls, []);
  assert.deepEqual(
    plain(
      await send(
        { name: "Ana Rojas", rut: "12.345.678-5" },
        request,
        JSON_TYPE,
        ORIGIN,
      ),
    ),
    { person },
  );
  await send(
    { name: "Ana", rut: "12345678-5", userId: null },
    request,
    JSON_TYPE,
    ORIGIN,
  );
  await send(
    { name: "Ana", rut: "12345678-5", userId: MEMBER.toUpperCase() },
    request,
    JSON_TYPE,
    ORIGIN,
  );
  // The text is passed as it came: the use case judges it.
  assert.deepEqual(calls, [
    [
      "createPerson",
      { ...who, name: "Ana Rojas", rut: "12.345.678-5", userId: null },
    ],
    ["createPerson", { ...who, name: "Ana", rut: "12345678-5", userId: null }],
    [
      "createPerson",
      { ...who, name: "Ana", rut: "12345678-5", userId: MEMBER },
    ],
  ]);
});

test("changing a person changes what is sent and leaves out the rest", async () => {
  const { controller, person, calls } = people();
  const send = (body, ...rest) => controller.update(ID, body, ...rest);
  await refusesUntrusted(send, calls);
  await assert.rejects(
    controller.update("nope", { name: "x" }, request, JSON_TYPE, ORIGIN),
    status(404),
  );
  for (const body of [
    {},
    { name: null },
    { name: 3 },
    { rut: 3 },
    { rut: null },
    { active: "yes" },
    { active: null },
    { userId: "nope" },
    { userId: 3 },
  ])
    await assert.rejects(
      send(body, request, JSON_TYPE, ORIGIN),
      status(400, "Invalid request"),
      JSON.stringify(body),
    );
  assert.deepEqual(calls, []);
  assert.deepEqual(
    plain(await send({ name: "Ana" }, request, JSON_TYPE, ORIGIN)),
    { person },
  );
  await send({ active: false }, request, JSON_TYPE, ORIGIN);
  await send({ rut: "12.345.678-5" }, request, JSON_TYPE, ORIGIN);
  await send({ userId: null }, request, JSON_TYPE, ORIGIN);
  await send({ userId: MEMBER.toUpperCase() }, request, JSON_TYPE, ORIGIN);
  const one = { ...who, personId: ID };
  // A member left out stays: only an explicit null unlinks.
  assert.deepEqual(calls, [
    ["updatePerson", { ...one, name: "Ana" }],
    ["updatePerson", { ...one, active: false }],
    ["updatePerson", { ...one, rut: "12.345.678-5" }],
    ["updatePerson", { ...one, userId: null }],
    ["updatePerson", { ...one, userId: MEMBER }],
  ]);
});

test("person refusals become 400, 403, 404 and 409", async () => {
  const { controller, module, state } = people();
  const create = () =>
    controller.create(
      { name: "x", rut: "12345678-5" },
      request,
      JSON_TYPE,
      ORIGIN,
    );
  const update = () =>
    controller.update(ID, { name: "x" }, request, JSON_TYPE, ORIGIN);
  for (const attempt of [create, update]) {
    state.failure = new module.InvalidPerson();
    await assert.rejects(attempt(), status(400, "Invalid request"));
    state.failure = new NotAnInventoryManager();
    await assert.rejects(attempt(), status(403, "Forbidden"));
    for (const name of ["PersonRutTaken", "MemberAlreadyLinked"]) {
      state.failure = new module[name]();
      await assert.rejects(attempt(), status(409, name));
    }
    for (const name of ["PersonNotFound", "LinkedMemberNotFound"]) {
      state.failure = new module[name]();
      await assert.rejects(attempt(), status(404, "Not Found"));
    }
    state.failure = new Error("database down");
    await assert.rejects(attempt(), (error) => error === state.failure);
  }
});
