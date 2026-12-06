const test = require("node:test");
const assert = require("node:assert/strict");
const { Buffer } = require("node:buffer");
const { load, plain } = require("../scripts/fixtures/inventory-load.cjs");
const nest = require("../apps/api/node_modules/@nestjs/common");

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

/** Application functions that record their input and fail on request. */
function useCases(errors, results) {
  const calls = [];
  const state = { failure: undefined };
  const module = Object.fromEntries(
    Object.entries(results).map(([name, result]) => [
      name,
      async (_db, ...inputs) => {
        if (state.failure) throw state.failure;
        calls.push([name, ...plain(inputs)]);
        return result;
      },
    ]),
  );
  for (const name of errors)
    module[name] = class extends Error {
      constructor() {
        super(name);
      }
    };
  return { module, calls, state };
}

const status = (expected, message) => (error) => {
  assert.equal(error.getStatus(), expected, error.message);
  if (message) assert.equal(error.message, message);
  return true;
};

function categories() {
  const rules = load("modules/inventario/dominio/category.ts", {
    "../../../common/display-name": load("common/display-name.ts"),
  });
  const category = { id: ID, group: "EppEra", name: "Casco" };
  const service = useCases(
    [
      "InvalidCategoryName",
      "CategoryNotFound",
      "CategoryNameTaken",
      "CategoryGroupInUse",
    ],
    {
      listCategories: [category],
      createCategory: category,
      updateCategory: category,
    },
  );
  const { CategoryController } = load(
    "modules/inventario/http/category-controller.ts",
    {
      "@nestjs/common": nest,
      "../../identidad": identidad,
      "../../organizaciones": { NotAnInventoryManager },
      "../../../common/json-request": jsonRequest,
      "../../../common/organization-scope": { canonicalOrganizationId },
      "../dominio/category": rules,
      "../aplicacion/categories": service.module,
    },
  );
  return { controller: new CategoryController({}), category, ...service };
}

function places() {
  const place = { id: ID, parentId: null, name: "Cuartel" };
  const service = useCases(
    [
      "InvalidPlaceName",
      "PlaceNotFound",
      "ParentPlaceNotFound",
      "PlaceNameTaken",
      "PlaceCycle",
    ],
    { listPlaces: [place], createPlace: place, updatePlace: place },
  );
  const { PlaceController } = load(
    "modules/organizaciones/http/place-controller.ts",
    {
      "@nestjs/common": nest,
      "../../identidad": identidad,
      "../../../common/json-request": jsonRequest,
      "../../../common/organization-scope": { canonicalOrganizationId },
      "../aplicacion/inventory-manager": { NotAnInventoryManager },
      "../aplicacion/places": service.module,
    },
  );
  return { controller: new PlaceController({}), place, ...service };
}

class PlaceNotFound extends Error {}
class CategoryNotFound extends Error {}

function assets() {
  const asset = { id: ID, code: "BX-04" };
  const service = useCases(
    [
      "InvalidAsset",
      "AssetNotFound",
      "AssetCodeTaken",
      "AssetDecommissioned",
      "ContainerNotFound",
      "NotACart",
      "NotContainable",
      "CartHasContents",
      "AssetAssigned",
      "AssetHasMovements",
      "AssetHasWorkOrders",
      "AssetHasInspections",
      "AssetHasOpenWorkOrder",
    ],
    {
      listAssets: { assets: [asset], nextCursor: null },
      readAsset: asset,
      createAsset: asset,
      updateAsset: asset,
      decommissionAsset: asset,
      deleteAsset: undefined,
      regenerateQrToken: asset,
    },
  );
  const { AssetController } = load(
    "modules/inventario/http/asset-controller.ts",
    {
      "@nestjs/common": nest,
      "../../identidad": identidad,
      "../../organizaciones": { NotAnInventoryManager, PlaceNotFound },
      "../../../common/json-request": jsonRequest,
      "../../../common/organization-scope": { canonicalOrganizationId },
      "../aplicacion/assets": service.module,
      "../aplicacion/categories": { CategoryNotFound },
    },
  );
  return { controller: new AssetController({}), asset, ...service };
}

/** Every change needs a trusted origin and a JSON object, in that order. */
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

test("categories are read for the organization the guard allowed", async () => {
  const { controller, category, calls } = categories();
  assert.deepEqual(plain(await controller.list(request)), {
    categories: [category],
  });
  assert.deepEqual(calls, [["listCategories", "org-1"]]);
  await assert.rejects(controller.list({}), status(403));
});

test("creating a category checks the request before using it", async () => {
  const { controller, category, calls } = categories();
  const send = (body, ...rest) => controller.create(body, ...rest);
  await refusesUntrusted(send, calls);
  for (const body of [
    { name: "Casco" },
    { group: "EppEra" },
    { group: "Otro", name: "Casco" },
    { group: "EppEra", name: 3 },
    [],
  ])
    await assert.rejects(
      send(body, request, JSON_TYPE, ORIGIN),
      status(400, "Invalid request"),
      JSON.stringify(body),
    );
  assert.deepEqual(calls, []);
  const body = {
    group: "EppEra",
    name: "Casco",
    organizationId: "org-2",
    actorAccountId: "intruder",
  };
  assert.deepEqual(plain(await send(body, request, JSON_TYPE, ORIGIN)), {
    category,
  });
  assert.deepEqual(calls, [
    [
      "createCategory",
      {
        organizationId: "org-1",
        actorAccountId: "account-1",
        group: "EppEra",
        name: "Casco",
      },
    ],
  ]);
});

test("changing a category needs its id and something to change", async () => {
  const { controller, category, calls } = categories();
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
    { group: "Otro" },
    { group: null, name: "x" },
  ])
    await assert.rejects(
      send(body, request, JSON_TYPE, ORIGIN),
      status(400, "Invalid request"),
      JSON.stringify(body),
    );
  assert.deepEqual(calls, []);
  assert.deepEqual(
    plain(
      await controller.update(
        ID.toUpperCase(),
        { name: "Casco" },
        request,
        JSON_TYPE,
        ORIGIN,
      ),
    ),
    { category },
  );
  await send({ group: "MaterialMayor" }, request, JSON_TYPE, ORIGIN);
  const who = {
    organizationId: "org-1",
    actorAccountId: "account-1",
    categoryId: ID,
  };
  assert.deepEqual(calls, [
    ["updateCategory", { ...who, name: "Casco" }],
    ["updateCategory", { ...who, group: "MaterialMayor" }],
  ]);
});

test("category refusals become 400, 403, 404 and 409", async () => {
  const { controller, module, state } = categories();
  const create = () =>
    controller.create(
      { group: "EppEra", name: "x" },
      request,
      JSON_TYPE,
      ORIGIN,
    );
  const update = () =>
    controller.update(ID, { name: "x" }, request, JSON_TYPE, ORIGIN);
  for (const attempt of [create, update]) {
    state.failure = new module.InvalidCategoryName();
    await assert.rejects(attempt(), status(400, "Invalid request"));
    state.failure = new module.CategoryNameTaken();
    await assert.rejects(attempt(), status(409, "CategoryNameTaken"));
    // The group that its carts, or what is inside them, need.
    state.failure = new module.CategoryGroupInUse();
    await assert.rejects(attempt(), status(409, "CategoryGroupInUse"));
    state.failure = new module.CategoryNotFound();
    await assert.rejects(attempt(), status(404, "Not Found"));
    state.failure = new NotAnInventoryManager();
    await assert.rejects(attempt(), status(403, "Forbidden"));
    state.failure = new Error("database down");
    await assert.rejects(attempt(), (error) => error === state.failure);
  }
});

test("places are read for the organization the guard allowed", async () => {
  const { controller, place, calls } = places();
  assert.deepEqual(plain(await controller.list(request)), {
    places: [place],
  });
  assert.deepEqual(calls, [["listPlaces", "org-1"]]);
  await assert.rejects(controller.list({}), status(403));
});

test("creating a place takes an optional parent", async () => {
  const { controller, place, calls } = places();
  const send = (body, ...rest) => controller.create(body, ...rest);
  await refusesUntrusted(send, calls);
  for (const body of [
    {},
    { name: 3 },
    { name: "x", parentId: "nope" },
    { name: "x", parentId: 3 },
    { name: "x", parentId: "" },
  ])
    await assert.rejects(
      send(body, request, JSON_TYPE, ORIGIN),
      status(400, "Invalid request"),
      JSON.stringify(body),
    );
  assert.deepEqual(calls, []);
  assert.deepEqual(
    plain(await send({ name: "Cuartel" }, request, JSON_TYPE, ORIGIN)),
    { place },
  );
  await send({ name: "a", parentId: null }, request, JSON_TYPE, ORIGIN);
  await send(
    { name: "b", parentId: ID.toUpperCase() },
    request,
    JSON_TYPE,
    ORIGIN,
  );
  const who = { organizationId: "org-1", actorAccountId: "account-1" };
  assert.deepEqual(calls, [
    ["createPlace", { ...who, name: "Cuartel", parentId: null }],
    ["createPlace", { ...who, name: "a", parentId: null }],
    ["createPlace", { ...who, name: "b", parentId: ID }],
  ]);
});

test("changing a place renames it, moves it or both", async () => {
  const { controller, place, calls } = places();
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
    { parentId: "nope" },
    { parentId: 3, name: "x" },
  ])
    await assert.rejects(
      send(body, request, JSON_TYPE, ORIGIN),
      status(400, "Invalid request"),
      JSON.stringify(body),
    );
  assert.deepEqual(calls, []);
  assert.deepEqual(
    plain(await send({ name: "x" }, request, JSON_TYPE, ORIGIN)),
    { place },
  );
  await send({ parentId: null }, request, JSON_TYPE, ORIGIN);
  await send(
    { parentId: ID.toUpperCase(), name: "y" },
    request,
    JSON_TYPE,
    ORIGIN,
  );
  const who = {
    organizationId: "org-1",
    actorAccountId: "account-1",
    placeId: ID,
  };
  // A parent left out stays out: only an explicit null makes a root.
  assert.deepEqual(calls, [
    ["updatePlace", { ...who, name: "x" }],
    ["updatePlace", { ...who, parentId: null }],
    ["updatePlace", { ...who, parentId: ID, name: "y" }],
  ]);
});

test("place refusals become 400, 403, 404 and 409", async () => {
  const { controller, module, state } = places();
  const create = () =>
    controller.create({ name: "x" }, request, JSON_TYPE, ORIGIN);
  const update = () =>
    controller.update(ID, { name: "x" }, request, JSON_TYPE, ORIGIN);
  for (const attempt of [create, update]) {
    state.failure = new module.InvalidPlaceName();
    await assert.rejects(attempt(), status(400, "Invalid request"));
    state.failure = new NotAnInventoryManager();
    await assert.rejects(attempt(), status(403, "Forbidden"));
    for (const name of ["PlaceNameTaken", "PlaceCycle"]) {
      state.failure = new module[name]();
      await assert.rejects(attempt(), status(409, name));
    }
    for (const name of ["PlaceNotFound", "ParentPlaceNotFound"]) {
      state.failure = new module[name]();
      await assert.rejects(attempt(), status(404, "Not Found"));
    }
    state.failure = new Error("database down");
    await assert.rejects(attempt(), (error) => error === state.failure);
  }
});

test("an answer that carries a QR token is not cached", () => {
  const { controller } = assets();
  for (const route of ["read", "regenerateQr"])
    assert.deepEqual(
      plain(Reflect.getMetadata("__headers__", controller[route])),
      [{ name: "Cache-Control", value: "no-store" }],
      route,
    );
});

test("assets are read for the organization the guard allowed", async () => {
  const { controller, asset, calls, module, state } = assets();
  assert.deepEqual(plain(await controller.list(request, {})), {
    assets: [asset],
    nextCursor: null,
  });
  // What was asked for goes to the use case as it came; it is the one to read it.
  const query = { q: "pitón", state: "DE_BAJA", cursor: "x", more: ["a", "b"] };
  await controller.list(request, query);
  assert.deepEqual(plain(await controller.read(ID.toUpperCase(), request)), {
    asset,
  });
  assert.deepEqual(calls, [
    ["listAssets", "org-1", {}],
    ["listAssets", "org-1", query],
    ["readAsset", "org-1", ID],
  ]);
  await assert.rejects(controller.list({}, {}), status(403));
  await assert.rejects(controller.read(ID, {}), status(403));
  for (const id of ["nope", "", `${ID}0`, "\ud800", "\u0000"])
    await assert.rejects(
      controller.read(id, request),
      status(404),
      JSON.stringify(id),
    );
  assert.equal(calls.length, 3);
  state.failure = new module.AssetNotFound();
  await assert.rejects(controller.read(ID, request), status(404, "Not Found"));
  // A query that cannot be read is a bad request, not a failure of the server.
  state.failure = new module.InvalidAsset();
  await assert.rejects(
    controller.list(request, { q: "x" }),
    status(400, "Invalid request"),
  );
});

test("creating an asset passes what was sent, and who sent it", async () => {
  const { controller, asset, calls } = assets();
  const send = (body, ...rest) => controller.create(body, ...rest);
  await refusesUntrusted(send, calls);
  const body = {
    code: "BX-04",
    organizationId: "org-2",
    actorAccountId: "intruder",
  };
  assert.deepEqual(plain(await send(body, request, JSON_TYPE, ORIGIN)), {
    asset,
  });
  assert.deepEqual(calls, [
    [
      "createAsset",
      { organizationId: "org-1", actorAccountId: "account-1", fields: body },
    ],
  ]);
});

test("changing an asset needs its id", async () => {
  const { controller, asset, calls } = assets();
  const send = (body, ...rest) => controller.update(ID, body, ...rest);
  await refusesUntrusted(send, calls);
  await assert.rejects(
    controller.update("nope", { name: "x" }, request, JSON_TYPE, ORIGIN),
    status(404),
  );
  assert.deepEqual(calls, []);
  assert.deepEqual(
    plain(
      await controller.update(
        ID.toUpperCase(),
        { name: "x", id: "other", assetId: "other" },
        request,
        JSON_TYPE,
        ORIGIN,
      ),
    ),
    { asset },
  );
  assert.deepEqual(calls, [
    [
      "updateAsset",
      {
        organizationId: "org-1",
        actorAccountId: "account-1",
        assetId: ID,
        fields: { name: "x", id: "other", assetId: "other" },
      },
    ],
  ]);
});

test("asset refusals become 400, 403, 404 and 409", async () => {
  const { controller, module, state } = assets();
  const create = () => controller.create({}, request, JSON_TYPE, ORIGIN);
  const update = () => controller.update(ID, {}, request, JSON_TYPE, ORIGIN);
  for (const attempt of [create, update]) {
    state.failure = new module.InvalidAsset();
    await assert.rejects(attempt(), status(400, "Invalid request"));
    state.failure = new module.AssetCodeTaken();
    await assert.rejects(attempt(), status(409, "AssetCodeTaken"));
    // What cannot be a cart, what cannot go inside one, and a cart that holds.
    for (const conflict of ["NotACart", "NotContainable", "CartHasContents"]) {
      state.failure = new module[conflict]();
      await assert.rejects(attempt(), status(409, conflict));
    }
    for (const missing of [
      new module.AssetNotFound(),
      new CategoryNotFound(),
      new PlaceNotFound(),
      new module.ContainerNotFound(),
    ]) {
      state.failure = missing;
      await assert.rejects(attempt(), status(404, "Not Found"));
    }
    state.failure = new NotAnInventoryManager();
    await assert.rejects(attempt(), status(403, "Forbidden"));
    state.failure = new Error("database down");
    await assert.rejects(attempt(), (error) => error === state.failure);
  }
});

test("a new QR needs a trusted origin and an asset id, and no body", async () => {
  const { controller, asset, calls } = assets();
  for (const origin of [undefined, "https://evil.test"])
    await assert.rejects(
      controller.regenerateQr(ID, request, origin),
      status(403),
    );
  await assert.rejects(
    controller.regenerateQr(ID, {}, ORIGIN),
    status(403),
    "no session",
  );
  await assert.rejects(
    controller.regenerateQr("nope", request, ORIGIN),
    status(404),
  );
  assert.deepEqual(calls, []);
  assert.deepEqual(
    plain(await controller.regenerateQr(ID.toUpperCase(), request, ORIGIN)),
    { asset },
  );
  assert.deepEqual(calls, [
    [
      "regenerateQrToken",
      { organizationId: "org-1", actorAccountId: "account-1", assetId: ID },
    ],
  ]);
});

test("a new QR is refused with 403, 404 or 409", async () => {
  const { controller, module, state } = assets();
  const attempt = () => controller.regenerateQr(ID, request, ORIGIN);
  state.failure = new module.AssetNotFound();
  await assert.rejects(attempt(), status(404, "Not Found"));
  state.failure = new module.AssetDecommissioned();
  await assert.rejects(attempt(), status(409, "AssetDecommissioned"));
  state.failure = new NotAnInventoryManager();
  await assert.rejects(attempt(), status(403, "Forbidden"));
  state.failure = new Error("database down");
  await assert.rejects(attempt(), (error) => error === state.failure);
});

test("a baja needs a trusted origin, a JSON body and an asset id", async () => {
  const { controller, asset, calls } = assets();
  const send = (body, ...rest) => controller.decommission(ID, body, ...rest);
  await refusesUntrusted(send, calls);
  await assert.rejects(
    controller.decommission("nope", {}, request, JSON_TYPE, ORIGIN),
    status(404),
  );
  assert.deepEqual(calls, []);
  const fields = {
    decommissionedOn: "2026-03-04",
    decommissionReason: "Dañada",
    id: "other",
    state: "OPERATIVO",
  };
  assert.deepEqual(
    plain(
      await controller.decommission(
        ID.toUpperCase(),
        fields,
        request,
        JSON_TYPE,
        ORIGIN,
      ),
    ),
    { asset },
  );
  // What was sent goes on as it came, and who sent it comes from the session.
  assert.deepEqual(calls, [
    [
      "decommissionAsset",
      {
        organizationId: "org-1",
        actorAccountId: "account-1",
        assetId: ID,
        fields,
      },
    ],
  ]);
});

test("deleting an asset needs a trusted origin and an asset id, and no body", async () => {
  const { controller, calls } = assets();
  for (const origin of [undefined, "https://evil.test"])
    await assert.rejects(controller.remove(ID, request, origin), status(403));
  await assert.rejects(controller.remove(ID, {}, ORIGIN), status(403));
  await assert.rejects(controller.remove("nope", request, ORIGIN), status(404));
  assert.deepEqual(calls, []);
  assert.deepEqual(
    plain(await controller.remove(ID.toUpperCase(), request, ORIGIN)),
    { deleted: true },
  );
  assert.deepEqual(calls, [
    [
      "deleteAsset",
      { organizationId: "org-1", actorAccountId: "account-1", assetId: ID },
    ],
  ]);
});

test("a baja and a deletion are refused with 400, 403, 404 or 409", async () => {
  const { controller, module, state } = assets();
  const decommission = () =>
    controller.decommission(ID, {}, request, JSON_TYPE, ORIGIN);
  const remove = () => controller.remove(ID, request, ORIGIN);
  for (const attempt of [decommission, remove]) {
    state.failure = new module.AssetNotFound();
    await assert.rejects(attempt(), status(404, "Not Found"));
    state.failure = new module.AssetDecommissioned();
    await assert.rejects(attempt(), status(409, "AssetDecommissioned"));
    // A cart with contents is neither retired nor deleted.
    state.failure = new module.CartHasContents();
    await assert.rejects(attempt(), status(409, "CartHasContents"));
    state.failure = new NotAnInventoryManager();
    await assert.rejects(attempt(), status(403, "Forbidden"));
    state.failure = new Error("database down");
    await assert.rejects(attempt(), (error) => error === state.failure);
  }
  state.failure = new module.InvalidAsset();
  await assert.rejects(decommission(), status(400, "Invalid request"));
  // What is held is not retired, and what has movements is not deleted.
  state.failure = new module.AssetAssigned();
  await assert.rejects(decommission(), status(409, "AssetAssigned"));
  state.failure = new module.AssetHasMovements();
  await assert.rejects(remove(), status(409, "AssetHasMovements"));
  // What has work orders or inspections is not deleted, and what has one open
  // is not retired.
  state.failure = new module.AssetHasWorkOrders();
  await assert.rejects(remove(), status(409, "AssetHasWorkOrders"));
  state.failure = new module.AssetHasInspections();
  await assert.rejects(remove(), status(409, "AssetHasInspections"));
  state.failure = new module.AssetHasOpenWorkOrder();
  await assert.rejects(decommission(), status(409, "AssetHasOpenWorkOrder"));
});

const PHOTO_ID = "9a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d";

function photos() {
  const ports = load("modules/inventario/aplicacion/photo-ports.ts");
  const photo = { id: PHOTO_ID, main: true, url: "https://photos.test/p" };
  const calls = [];
  const logged = [];
  const state = { failure: undefined };
  const record =
    (name, result) =>
    async (_db, ...inputs) => {
      if (state.failure) throw state.failure;
      calls.push([name, ...inputs]);
      return result;
    };
  class PhotoNotFound extends Error {}
  class PhotoLimitReached extends Error {
    constructor() {
      super("An asset can have at most 5 photos");
    }
  }
  class AssetNotFound extends Error {}
  class AssetDecommissioned extends Error {}
  class PhotoUploadInterceptor {}
  const { PhotoController } = load(
    "modules/inventario/http/photo-controller.ts",
    {
      "@nestjs/common": {
        ...nest,
        Logger: {
          error: (...line) => logged.push(["error", ...line]),
          warn: (...line) => logged.push(["warn", ...line]),
        },
      },
      "../../identidad": identidad,
      "../../organizaciones": { NotAnInventoryManager },
      "../../../common/json-request": jsonRequest,
      "../../../common/organization-scope": { canonicalOrganizationId },
      "../aplicacion/assets": { AssetNotFound, AssetDecommissioned },
      "../aplicacion/photo-ports": ports,
      "../aplicacion/photos": {
        PhotoNotFound,
        PhotoLimitReached,
        listPhotos: record("listPhotos", [photo]),
        addPhoto: record("addPhoto", photo),
        chooseMainPhoto: record("chooseMainPhoto", photo),
        removePhoto: record("removePhoto"),
      },
      "./photo-upload": { PhotoUploadInterceptor },
    },
  );
  const storage = { storage: true };
  const cleaner = { cleaner: true };
  return {
    controller: new PhotoController({}, storage, cleaner),
    PhotoController,
    PhotoUploadInterceptor,
    PhotoNotFound,
    PhotoLimitReached,
    AssetNotFound,
    AssetDecommissioned,
    ports,
    photo,
    storage,
    cleaner,
    calls,
    logged,
    state,
  };
}

const who = { organizationId: "org-1", actorAccountId: "account-1" };

test("photos are read for the organization the guard allowed, and no answer with an address is cached", async () => {
  const { controller, photo, storage, calls } = photos();
  assert.deepEqual(plain(await controller.list(ID.toUpperCase(), request)), {
    photos: [photo],
  });
  assert.deepEqual(calls, [["listPhotos", storage, "org-1", ID]]);
  await assert.rejects(controller.list(ID, {}), status(403));
  await assert.rejects(controller.list("nope", request), status(404));
  assert.equal(calls.length, 1);
  for (const route of ["list", "add", "chooseMain"])
    assert.deepEqual(
      plain(Reflect.getMetadata("__headers__", controller[route])),
      [{ name: "Cache-Control", value: "no-store" }],
      route,
    );
});

test("adding a photo goes through the upload checks and passes the file and who sent it", async () => {
  const found = photos();
  const { controller, photo, storage, cleaner, calls } = found;
  // The origin, the size and how many at once are checked before the body is read.
  assert.deepEqual(
    [...Reflect.getMetadata("__interceptors__", controller.add)],
    [found.PhotoUploadInterceptor],
  );
  const file = { buffer: Buffer.from("the file") };
  assert.deepEqual(plain(await controller.add(ID, file, request)), { photo });
  const [[name, services, input]] = calls;
  assert.equal(name, "addPhoto");
  assert.equal(services.storage, storage);
  assert.equal(services.cleaner, cleaner);
  assert.equal(typeof services.orphaned, "function");
  assert.equal(input.file, file.buffer);
  assert.deepEqual(plain({ ...input, file: undefined }), {
    ...who,
    assetId: ID,
  });
  await assert.rejects(
    controller.add(ID, undefined, request),
    status(400, "Invalid request"),
  );
  await assert.rejects(controller.add("nope", file, request), status(404));
  await assert.rejects(controller.add(ID, file, {}), status(403));
  assert.equal(calls.length, 1);
});

test("choosing the main photo and removing one need a trusted origin and both identifiers, and no body", async () => {
  const { controller, photo, storage, calls } = photos();
  const routes = [
    (asset, id, from, origin) => controller.chooseMain(asset, id, from, origin),
    (asset, id, from, origin) => controller.remove(asset, id, from, origin),
  ];
  for (const send of routes) {
    for (const origin of [undefined, "https://evil.test"])
      await assert.rejects(send(ID, PHOTO_ID, request, origin), status(403));
    await assert.rejects(send(ID, PHOTO_ID, {}, ORIGIN), status(403));
    await assert.rejects(send("nope", PHOTO_ID, request, ORIGIN), status(404));
    await assert.rejects(send(ID, "nope", request, ORIGIN), status(404));
  }
  assert.deepEqual(calls, []);

  const upper = [ID.toUpperCase(), PHOTO_ID.toUpperCase(), request, ORIGIN];
  assert.deepEqual(plain(await controller.chooseMain(...upper)), { photo });
  assert.deepEqual(plain(await controller.remove(...upper)), {
    deleted: true,
  });
  const input = { ...who, assetId: ID, photoId: PHOTO_ID };
  assert.equal(calls[0][1], storage);
  assert.deepEqual(plain(calls[0][2]), input);
  assert.equal(calls[1][1].storage, storage);
  assert.equal(typeof calls[1][1].orphaned, "function");
  assert.deepEqual(plain(calls[1][2]), input);
  assert.deepEqual(
    calls.map(([name]) => name),
    ["chooseMainPhoto", "removePhoto"],
  );
});

test("photo refusals become 400, 403, 404, 409, 413 and 415", async () => {
  const found = photos();
  const { controller, state, ports, logged } = found;
  const file = { buffer: Buffer.from("x") };
  const attempts = [
    () => controller.list(ID, request),
    () => controller.add(ID, file, request),
    () => controller.chooseMain(ID, PHOTO_ID, request, ORIGIN),
    () => controller.remove(ID, PHOTO_ID, request, ORIGIN),
  ];
  for (const attempt of attempts) {
    for (const [failure, code, message] of [
      [new found.AssetNotFound(), 404, "Not Found"],
      [new found.PhotoNotFound(), 404, "Not Found"],
      [new found.AssetDecommissioned("retired"), 409, "retired"],
      [
        new found.PhotoLimitReached(),
        409,
        "An asset can have at most 5 photos",
      ],
      [new NotAnInventoryManager(), 403, "Forbidden"],
      [new ports.UnsupportedImage("size"), 413, "The image is too large"],
      [
        new ports.UnsupportedImage("type"),
        415,
        "Only JPEG, PNG and WebP images are accepted",
      ],
      [
        new ports.UnsupportedImage("unreadable"),
        400,
        "The image could not be read",
      ],
    ]) {
      state.failure = failure;
      await assert.rejects(attempt(), status(code, message));
    }
    state.failure = new Error("database down");
    await assert.rejects(attempt(), (error) => error === state.failure);
  }
  assert.deepEqual(logged, []);
});

test("a failure of the server answers 503 and its cause goes to the log only", async () => {
  const { controller, state, ports, logged } = photos();
  const attempt = () =>
    controller.add(ID, { buffer: Buffer.from("x") }, request);
  const answered = async (failure, code) => {
    state.failure = failure;
    logged.length = 0;
    await assert.rejects(attempt(), (error) => {
      assert.equal(error.getStatus(), code);
      // Nothing of the cause in what the client is sent.
      assert.doesNotMatch(
        JSON.stringify(error.getResponse()),
        /secret|vips|AccessDenied|space left/i,
      );
      return true;
    });
    return logged;
  };
  assert.deepEqual(
    await answered(new ports.PhotoStorageError("AccessDenied"), 503),
    [["error", "Photo storage failed: AccessDenied", "PhotoController"]],
  );
  assert.deepEqual(
    await answered(
      new ports.ImageProcessingFailed({
        cause: new Error("vips: unable to write\nsystem error: No space left"),
      }),
      503,
    ),
    [
      [
        "error",
        "Photo processing failed: vips: unable to write system error: No space left",
        "PhotoController",
      ],
    ],
  );
  // A broken file may hide a fault the words did not give away.
  assert.deepEqual(
    await answered(
      new ports.UnsupportedImage("unreadable", {
        cause: new Error(`VipsJpeg: premature end\r\n${"x".repeat(500)}`),
      }),
      400,
    ),
    [
      [
        "warn",
        `Photo refused: VipsJpeg: premature end ${"x".repeat(500)}`.slice(
          0,
          "Photo refused: ".length + 200,
        ),
        "PhotoController",
      ],
    ],
  );
  // A cause that is no Error, or none at all, still says so.
  assert.deepEqual(await answered(new ports.ImageProcessingFailed(), 503), [
    ["error", "Photo processing failed: unknown", "PhotoController"],
  ]);
});

test("an object that may be left in the storage is logged with its key and a code", async () => {
  const { controller, calls, logged, ports } = photos();
  await controller.add(ID, { buffer: Buffer.from("x") }, request);
  await controller.remove(ID, PHOTO_ID, request, ORIGIN);
  for (const [, services] of calls) {
    logged.length = 0;
    services.orphaned("organizations/o/assets/a/p.webp", {
      name: "Error",
      message: "a password in a message",
    });
    services.orphaned(
      "organizations/o/assets/a/p.webp",
      new ports.PhotoStorageError("TimeoutError"),
    );
    assert.deepEqual(logged, [
      [
        "error",
        "Photo object may be left in the storage: organizations/o/assets/a/p.webp (Error)",
        "PhotoController",
      ],
      [
        "error",
        "Photo object may be left in the storage: organizations/o/assets/a/p.webp (TimeoutError)",
        "PhotoController",
      ],
    ]);
  }
});
