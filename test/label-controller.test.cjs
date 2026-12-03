const test = require("node:test");
const assert = require("node:assert/strict");
const { Buffer } = require("node:buffer");
const { load, plain } = require("../scripts/fixtures/inventory-load.cjs");
const nest = require("../apps/api/node_modules/@nestjs/common");

const ORIGIN = "https://app.example.test";
const JSON_TYPE = "application/json; charset=utf-8";
const SESSION_ACCOUNT = Symbol("session");
const REQUEST_ORGANIZATION = Symbol("organization");
const request = {
  [SESSION_ACCOUNT]: "account-1",
  [REQUEST_ORGANIZATION]: "org-1",
};

function controller() {
  const errors = Object.fromEntries(
    [
      "InvalidLabelRequest",
      "NothingToLabel",
      "TooManyLabels",
      "AssetNotFound",
      "AssetDecommissioned",
      "PlaceNotFound",
      "LabelSheetFailed",
    ].map((name) => [
      name,
      class extends Error {
        constructor(message = name, cause) {
          super(message, { cause });
        }
      },
    ]),
  );
  const calls = [];
  const logged = [];
  const state = {
    read: undefined,
    make: async () => Buffer.from("%PDF-the document"),
  };
  const jsonRequest = load("common/json-request.ts", {
    "@nestjs/common": nest,
    "./login-origin": { isTrustedLoginOrigin: (origin) => origin === ORIGIN },
  });
  const { LabelController } = load(
    "modules/reportes/http/label-controller.ts",
    {
      "@nestjs/common": {
        ...nest,
        Logger: { error: (message) => logged.push(message) },
      },
      "../../identidad": {
        SESSION_ACCOUNT,
        REQUEST_ORGANIZATION,
        RequirePermission: () => () => {},
      },
      "../../inventario": errors,
      "../../organizaciones": errors,
      "../../../common/json-request": jsonRequest,
      "../../../common/concurrency-gate": load("common/concurrency-gate.ts"),
      "../aplicacion/label-ports": errors,
      "../aplicacion/labels": {
        ...errors,
        readLabelRequest: (fields) => {
          if (state.read) throw state.read;
          return { read: plain(fields) };
        },
        makeLabelSheet: (...inputs) => {
          calls.push(plain(inputs.slice(2)));
          return state.make();
        },
      },
    },
  );
  const instance = new LabelController(
    "db",
    "renderer",
    "https://app.example.test/",
  );
  const headers = {};
  // Spread over the defaults, so that a header sent as undefined stays missing.
  const create = (sent = {}) => {
    const { body, contentType, origin, who } = {
      body: { size: 3 },
      contentType: JSON_TYPE,
      origin: ORIGIN,
      who: request,
      ...sent,
    };
    return instance.create(body, who, contentType, origin, {
      setHeader: (name, value) => (headers[name] = value),
    });
  };
  return { create, calls, logged, state, errors, headers };
}

const status = (expected, message) => (error) => {
  assert.equal(error.getStatus(), expected, error.message);
  if (message) assert.equal(error.message, message);
  return true;
};

async function bytes(file) {
  const parts = [];
  for await (const part of file.getStream()) parts.push(part);
  return Buffer.concat(parts).toString();
}

test("labels: the answer is the document, to be saved as a PDF", async () => {
  const { create, calls } = controller();
  const answer = await create({ body: { size: 2, placeId: "p" } });
  assert.ok(answer instanceof nest.StreamableFile);
  assert.equal(await bytes(answer), "%PDF-the document");
  const headers = answer.getHeaders();
  assert.equal(headers.type, "application/pdf");
  assert.equal(headers.disposition, 'attachment; filename="etiquetas.pdf"');
  assert.equal(headers.length, "%PDF-the document".length);
  // The organization comes from the guard, never from what was sent.
  assert.deepEqual(calls, [
    ["https://app.example.test/", "org-1", { read: { size: 2, placeId: "p" } }],
  ]);
});

test("labels: another origin, no JSON or no organization make nothing", async () => {
  const { create, calls } = controller();
  await assert.rejects(create({ origin: "https://evil.test" }), status(403));
  await assert.rejects(create({ origin: undefined }), status(403));
  await assert.rejects(create({ contentType: "text/plain" }), status(415));
  await assert.rejects(create({ body: "size=3" }), status(400));
  await assert.rejects(create({ who: {} }), status(403));
  assert.deepEqual(calls, []);
});

test("labels: each refusal has its status and, where it matters, its reason", async () => {
  const { create, state, errors } = controller();
  state.read = new errors.InvalidLabelRequest();
  await assert.rejects(create(), status(400, "Invalid request"));
  state.read = new errors.TooManyLabels();
  await assert.rejects(
    create(),
    status(409, "A sheet can hold at most 500 labels"),
  );
  state.read = undefined;
  const failing = (error) => (state.make = async () => Promise.reject(error));
  for (const [error, expected, message] of [
    [new errors.AssetNotFound(), 404],
    [new errors.PlaceNotFound(), 404],
    [
      new errors.AssetDecommissioned("A decommissioned asset has no label"),
      409,
      "A decommissioned asset has no label",
    ],
    [new errors.NothingToLabel(), 409, "There are no assets to label"],
    [new errors.TooManyLabels(), 409, "A sheet can hold at most 500 labels"],
  ]) {
    failing(error);
    await assert.rejects(create(), status(expected, message));
  }
  const unknown = new Error("database gone");
  failing(unknown);
  await assert.rejects(create(), (error) => error === unknown);
});

test("labels: a document that cannot be built answers 503 and is logged without tokens", async () => {
  const { create, state, errors, logged } = controller();
  state.make = async () =>
    Promise.reject(
      new errors.LabelSheetFailed(
        "failed",
        new Error(
          "bad data https://app.example.test/q/AbCdEfGhIjKlMnOpQrStUQ\nmore",
        ),
      ),
    );
  await assert.rejects(create(), status(503));
  assert.deepEqual(logged, [
    "Label sheet failed: bad data https://app.example.test/q/… more",
  ]);
});

test("labels: one document is made at a time, and the next is told to wait", async () => {
  const { create, state, headers, errors, calls } = controller();
  let finish;
  state.make = () => new Promise((resolve) => (finish = resolve));
  const first = create();
  await assert.rejects(
    create(),
    status(503, "A label sheet is already being made; try again shortly"),
  );
  assert.equal(headers["Retry-After"], "5");
  assert.equal(calls.length, 1);
  finish(Buffer.from("one"));
  await first;
  // The place is given back, after a failure too.
  state.make = async () => Promise.reject(new errors.NothingToLabel());
  await assert.rejects(create(), status(409));
  state.make = async () => Buffer.from("two");
  assert.equal(await bytes(await create()), "two");
});
