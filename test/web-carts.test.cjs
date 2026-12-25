const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { URLSearchParams } = require("node:url");

const assets = () => import("../apps/web/src/inventory/assets/asset.ts");
const assetList = () =>
  import("../apps/web/src/inventory/assets/asset-list.ts");
const assetForm = () =>
  import("../apps/web/src/inventory/assets/asset-form.ts");
const categories = () =>
  import("../apps/web/src/inventory/categories/category.ts");
const messages = () => import("../apps/web/src/inventory/messages.ts");
const http = () => import("../apps/web/src/api/http.ts");

const BASE = {
  id: "a-2",
  code: "M-1",
  name: "Manguera de 45 mm",
  categoryId: "c-2",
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
const IN_PLACE = { ...BASE, placeId: "p-1", containerId: null };
const IN_CART = { ...BASE, placeId: null, containerId: "a-1" };
const CART = {
  id: "a-1",
  code: "B-1",
  name: "Carro de rescate",
  placeId: "p-1",
};

/** What a person typed, by field; the rest is empty. */
const typed = (fields) => (name) => fields[name] ?? "";
const COMPLETE = {
  code: "M-1",
  name: "Manguera de 45 mm",
  categoryId: "c-2",
  state: "OPERATIVO",
};

test("web: an asset is in a place or inside a cart, never both and never neither", async () => {
  const { isAsset, readAsset } = await assets();
  assert.equal(isAsset(IN_PLACE), true);
  assert.equal(isAsset(IN_CART), true);
  assert.deepEqual(readAsset({ asset: IN_CART }), IN_CART);
  for (const wrong of [
    { placeId: "p-1", containerId: "a-1" },
    { placeId: null, containerId: null },
    { placeId: undefined },
    { containerId: undefined },
    { containerId: 1 },
    { placeId: 1 },
  ])
    assert.equal(
      isAsset({ ...IN_PLACE, ...wrong }),
      false,
      JSON.stringify(wrong),
    );
});

test("web: only an asset of Material Mayor may hold others", async () => {
  const { holdsOthers, cartCategoryIds } = await categories();
  const some = [
    { id: "c-1", group: "MaterialMayor", name: "Carros" },
    { id: "c-2", group: "MaterialMenor", name: "Mangueras" },
    { id: "c-3", group: "EppEra", name: "Cascos" },
    { id: "c-4", group: "MaterialMayor", name: "Camiones" },
  ];
  assert.deepEqual(cartCategoryIds(some), ["c-1", "c-4"]);
  assert.deepEqual(cartCategoryIds([]), []);
  assert.deepEqual(
    some.map((category) => holdsOthers(category)),
    [true, false, false, true],
  );
  // An asset without a known category holds nothing.
  assert.equal(holdsOthers(undefined), false);
});

test("web: where an asset is is told in one line, with its cart's place", async () => {
  const { locationOf } = await assets();
  const places = new Map([["p-1", "Sala de máquinas"]]);
  const carts = new Map([[CART.id, CART]]);
  assert.equal(locationOf(IN_PLACE, places, carts), "Sala de máquinas");
  assert.equal(
    locationOf(IN_CART, places, carts),
    "Carro B-1 · Sala de máquinas",
  );
  // A cart whose place is not known is still named.
  assert.equal(locationOf(IN_CART, new Map(), carts), "Carro B-1");
  assert.equal(
    locationOf(
      IN_CART,
      places,
      new Map([[CART.id, { ...CART, placeId: null }]]),
    ),
    "Carro B-1",
  );
  // What the page did not bring is not made up.
  assert.equal(locationOf(IN_CART, places, new Map()), "Dentro de un carro");
  assert.equal(
    locationOf({ ...IN_PLACE, placeId: "p-9" }, places, carts),
    "Sin dato",
  );
});

test("web: a page of the list brings the carts of what it lists", async () => {
  const { readAssetPage } = await assetList();
  assert.deepEqual(
    readAssetPage({
      assets: [IN_PLACE, IN_CART],
      containers: [CART, { ...CART, id: "a-3", placeId: null }],
      nextCursor: null,
    }),
    {
      assets: [IN_PLACE, IN_CART],
      containers: [CART, { ...CART, id: "a-3", placeId: null }],
      nextCursor: null,
    },
  );
  // An answer without them, or with one that is not a cart, is not understood.
  for (const containers of [
    undefined,
    null,
    {},
    "x",
    [null],
    [{ id: "a-1" }],
    [{ ...CART, placeId: 1 }],
    [{ ...CART, code: undefined }],
  ])
    assert.equal(
      readAssetPage({ assets: [], containers, nextCursor: null }),
      undefined,
      JSON.stringify(containers),
    );
});

test("web: what is inside a cart is asked for by the cart, and the address never says it", async () => {
  const { listQuery, readFilters, addressOf, hasFilters, NO_FILTERS } =
    await assetList();
  // The filters of the address are the same as before.
  assert.deepEqual(NO_FILTERS, {
    search: "",
    categoryId: "",
    placeId: "",
    state: "",
    acquiredFrom: "",
    acquiredTo: "",
    expiresFrom: "",
    expiresTo: "",
  });
  const CART_ID = "44444444-4444-4444-8444-444444444444";
  assert.equal(
    listQuery({ ...NO_FILTERS, containerId: CART_ID }),
    `?containerId=${CART_ID}`,
  );
  assert.deepEqual(
    Object.fromEntries(
      new URLSearchParams(
        listQuery({ ...NO_FILTERS, containerId: CART_ID, state: "OPERATIVO" }),
      ),
    ),
    { containerId: CART_ID, state: "OPERATIVO" },
  );
  assert.equal(listQuery({ ...NO_FILTERS, containerId: "" }), "");
  // Nobody can ask for it from the address bar.
  const typedIn = new URLSearchParams(
    `contenedor=${CART_ID}&containerId=${CART_ID}`,
  );
  assert.deepEqual(readFilters(typedIn), NO_FILTERS);
  assert.equal(
    addressOf({ ...NO_FILTERS, containerId: CART_ID }).toString(),
    "",
  );
  assert.equal(hasFilters({ ...NO_FILTERS, containerId: CART_ID }), false);
});

test("web: the form places an asset in a place or inside a cart, and sends only the one chosen", async () => {
  const { readAssetForm } = await assetForm();
  const read = (fields, before) =>
    readAssetForm(typed({ ...COMPLETE, ...fields }), new Set(), before);

  // Without a choice it is a place, as before.
  assert.deepEqual(read({ placeId: "p-1" }).body.placeId, "p-1");
  assert.equal("containerId" in read({ placeId: "p-1" }).body, false);
  assert.deepEqual(read({}).errors, { placeId: "Elija un lugar." });

  const inPlace = read({ location: "place", placeId: "p-1" });
  assert.deepEqual(inPlace.errors, {});
  assert.equal(inPlace.body.placeId, "p-1");
  assert.equal("containerId" in inPlace.body, false);

  // A place left in the form does not travel with a cart.
  const inCart = read({ location: "cart", placeId: "p-1", containerId: "a-1" });
  assert.deepEqual(inCart.errors, {});
  assert.equal(inCart.body.containerId, "a-1");
  assert.equal("placeId" in inCart.body, false);
  assert.deepEqual(read({ location: "cart" }).errors, {
    containerId: "Elija un carro.",
  });
  // Only the choice made is asked for: a cart is not asked for a place.
  assert.deepEqual(read({ location: "cart", containerId: "a-1" }).errors, {});
});

test("web: editing an asset never sends where it is, which only a transfer changes", async () => {
  const { readAssetForm } = await assetForm();
  const read = (fields, before) =>
    readAssetForm(typed({ ...COMPLETE, ...fields }), new Set(), before);
  // The form no longer has the place or the cart: nothing about them is read,
  // not even what an old form left typed.
  for (const [fields, before] of [
    [{ location: "place", placeId: "p-1" }, IN_PLACE],
    [{ location: "cart", containerId: "a-1" }, IN_CART],
    [{ location: "cart", containerId: "a-1" }, IN_PLACE],
    [{ location: "place", placeId: "p-1" }, IN_CART],
    [{ location: "place", placeId: "p-9" }, IN_PLACE],
    [{ location: "cart", containerId: "a-7" }, IN_CART],
    [{ placeId: "p-9", containerId: "a-7" }, IN_PLACE],
  ])
    assert.deepEqual(read(fields, before), { errors: {}, body: {} });
  // Without a place or a cart there is nothing to ask for.
  assert.deepEqual(read({}, IN_PLACE), { errors: {}, body: {} });
  assert.deepEqual(read({}, IN_CART), { errors: {}, body: {} });
  // The rest of what is edited is sent as before.
  assert.deepEqual(read({ name: "Otro", placeId: "p-9" }, IN_PLACE).body, {
    name: "Otro",
  });
  assert.deepEqual(read({ name: "Otro" }, IN_CART).body, { name: "Otro" });
});

test("web: a refused save of a cart or of what is inside it says why", async () => {
  const { ApiError } = await http();
  const { saveProblem } = await messages();
  const said = (status, collection, reason) =>
    saveProblem(new ApiError(status, reason), collection);

  assert.deepEqual(
    said(
      409,
      "assets",
      "The asset cannot hold others: a cart is a Material Mayor asset in a place, not retired nor deleted",
    ),
    {
      field: "containerId",
      message:
        "Ese activo no puede contener otros: un carro es un activo de Material Mayor, en un lugar y sin baja.",
    },
  );
  assert.deepEqual(
    said(409, "assets", "An asset of Material Mayor cannot be inside a cart"),
    {
      field: "containerId",
      message: "Un activo de Material Mayor no puede estar dentro de un carro.",
    },
  );
  assert.deepEqual(
    said(409, "assets", "A cart with contents must stay Material Mayor"),
    {
      field: "categoryId",
      message:
        "Este carro tiene contenido: su categoría debe seguir siendo de Material Mayor.",
    },
  );
  assert.deepEqual(
    said(
      409,
      "categories",
      "A category of assets inside carts cannot be Material Mayor",
    ),
    {
      field: "group",
      message:
        "Hay activos de esta categoría dentro de carros: no puede ser de Material Mayor.",
    },
  );
  assert.deepEqual(
    said(
      409,
      "categories",
      "A category of carts with contents must stay Material Mayor",
    ),
    {
      field: "group",
      message:
        "Hay carros de esta categoría con contenido: debe seguir siendo de Material Mayor.",
    },
  );
  // What was said before still holds for the other conflicts.
  assert.deepEqual(said(409, "categories"), {
    field: "name",
    message: "Ya existe una categoría con ese nombre.",
  });
  assert.deepEqual(said(409, "assets").field, "code");
  // The cart may be gone, too.
  assert.deepEqual(said(404, "assets"), {
    message:
      "No se guardó: el activo, su categoría, su lugar o su carro ya no existe.",
  });
});

test("web: a baja or a deletion of a cart with contents is told apart from the rest", async () => {
  const { ApiError } = await http();
  const { decommissionProblem, deleteProblem } = await messages();
  const refused = (reason) => new ApiError(409, reason);

  assert.equal(
    decommissionProblem(
      refused(
        "A cart with contents cannot be decommissioned until it is empty",
      ),
    ),
    "No se registró la baja: el carro tiene contenido. Saque primero lo que hay dentro.",
  );
  assert.equal(
    deleteProblem(
      refused("A cart with contents cannot be deleted until it is empty"),
    ),
    "No se eliminó el activo: el carro tiene contenido. Saque primero lo que hay dentro.",
  );
  // The other conflict of each is as it was.
  assert.equal(
    decommissionProblem(refused("A decommissioned asset cannot be edited")),
    "No se registró la baja: el activo ya está dado de baja.",
  );
  assert.equal(
    deleteProblem(refused(undefined)),
    "No se eliminó el activo: está dado de baja y no se puede eliminar.",
  );
});

test("web: the reasons it reads are the ones the API gives", () => {
  // The web tells these conflicts apart by their reason, so a reason reworded
  // in the API would turn one message into another without a test noticing.
  const source = (file) =>
    fs.readFileSync(
      path.join(
        __dirname,
        "../apps/api/src/modules/inventario/aplicacion",
        file,
      ),
      "utf8",
    );
  const service = source("assets.ts");
  for (const reason of [
    "The asset cannot hold others: a cart is a Material Mayor asset in a place, not retired nor deleted",
    "An asset of Material Mayor cannot be inside a cart",
    "A cart with contents must stay Material Mayor",
    "A cart with contents cannot be decommissioned until it is empty",
    "A cart with contents cannot be deleted until it is empty",
  ])
    assert.ok(service.includes(`"${reason}"`), reason);
  const categories = source("categories.ts");
  for (const reason of [
    "A category of assets inside carts cannot be Material Mayor",
    "A category of carts with contents must stay Material Mayor",
  ])
    assert.ok(categories.includes(`"${reason}"`), reason);
});
