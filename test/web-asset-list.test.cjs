const test = require("node:test");
const assert = require("node:assert/strict");
const { URLSearchParams } = require("node:url");

const list = () => import("../apps/web/src/inventory/assets/asset-list.ts");

const CATEGORY = "11111111-1111-4111-8111-111111111111";
const PLACE = "22222222-2222-4222-8222-222222222222";
const CURSOR = "WyIyMDI2LTAxLTAxVDAwOjAwOjAwLjAwMFoiLCJ4Il0";
const ASSET = {
  id: "a-1",
  code: "BX-04",
  name: "Pitón de 52 mm",
  categoryId: CATEGORY,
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
const params = (text) => new URLSearchParams(text);

test("web: the address says what the list is asked for", async () => {
  const { readFilters, NO_FILTERS } = await list();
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
  assert.deepEqual(readFilters(params("")), NO_FILTERS);
  assert.deepEqual(
    readFilters(
      params(
        `buscar=piton&categoria=${CATEGORY}&lugar=${PLACE}&estado=de-baja`,
      ),
    ),
    {
      ...NO_FILTERS,
      search: "piton",
      categoryId: CATEGORY,
      placeId: PLACE,
      state: "DE_BAJA",
    },
  );
  for (const [state, token] of [
    ["operativo", "OPERATIVO"],
    ["en-mantencion", "EN_MANTENCION"],
    ["de-baja", "DE_BAJA"],
  ])
    assert.equal(readFilters(params(`estado=${state}`)).state, token);
  // Identifiers are compared as the API makes them.
  assert.equal(
    readFilters(params(`categoria=${CATEGORY.toUpperCase()}`)).categoryId,
    CATEGORY,
  );
  // What was typed around a search is not part of it; what is inside stays.
  assert.equal(
    readFilters(params("buscar=%20%20Pitón%20de%2052%20")).search,
    "Pitón de 52",
  );
  // The first of a name sent twice.
  assert.equal(readFilters(params("buscar=uno&buscar=dos")).search, "uno");
});

test("web: what the address says that cannot be asked for is left out", async () => {
  const { readFilters, NO_FILTERS } = await list();
  for (const wrong of [
    "categoria=x",
    "categoria=",
    `categoria=${CATEGORY}/../x`,
    "lugar=../../session",
    `lugar=${PLACE}%20`,
    "estado=",
    "estado=BAJA",
    "estado=DE_BAJA",
    "estado=de_baja",
    "estado=otro",
    "buscar=",
    "buscar=%20%20",
    "q=piton",
    "state=de-baja",
    "adquirido-desde=2026-02-30",
    "adquirido-hasta=01-02-2026",
    "vence-desde=",
    "vence-hasta=0999-01-01",
    "expiresTo=2026-01-01",
  ])
    assert.deepEqual(readFilters(params(wrong)), NO_FILTERS, wrong);
});

test("web: filters go back to the address as short as they can be", async () => {
  const { addressOf, readFilters, NO_FILTERS } = await list();
  assert.equal(addressOf(NO_FILTERS).toString(), "");
  const some = {
    ...NO_FILTERS,
    search: "ñandú & co",
    categoryId: CATEGORY,
    placeId: PLACE,
    state: "EN_MANTENCION",
  };
  assert.equal(
    addressOf(some).toString(),
    `buscar=%C3%B1and%C3%BA+%26+co&categoria=${CATEGORY}&lugar=${PLACE}&estado=en-mantencion`,
  );
  assert.deepEqual(readFilters(addressOf(some)), some);
  assert.equal(
    addressOf({ ...NO_FILTERS, state: "OPERATIVO" }).toString(),
    "estado=operativo",
  );
  // A search is kept as it is read: without what surrounds it.
  assert.equal(
    addressOf({ ...NO_FILTERS, search: "  piton " }).toString(),
    "buscar=piton",
  );
});

test("web: whether the list is filtered", async () => {
  const { hasFilters, NO_FILTERS } = await list();
  assert.equal(hasFilters(NO_FILTERS), false);
  for (const some of [
    { search: "x" },
    { categoryId: CATEGORY },
    { placeId: PLACE },
    { state: "DE_BAJA" },
    { acquiredFrom: "2026-01-01" },
    { expiresTo: "2026-01-01" },
  ])
    assert.equal(hasFilters({ ...NO_FILTERS, ...some }), true);
});

test("web: the API is asked for the filters and the page", async () => {
  const { listQuery, NO_FILTERS } = await list();
  assert.equal(listQuery(NO_FILTERS), "");
  assert.equal(listQuery(NO_FILTERS, CURSOR), `?cursor=${CURSOR}`);
  const params = new URLSearchParams(
    listQuery(
      {
        ...NO_FILTERS,
        search: "ñandú & co",
        categoryId: CATEGORY,
        placeId: PLACE,
        state: "DE_BAJA",
      },
      CURSOR,
    ),
  );
  assert.deepEqual(Object.fromEntries(params), {
    q: "ñandú & co",
    categoryId: CATEGORY,
    placeId: PLACE,
    state: "DE_BAJA",
    cursor: CURSOR,
  });
  // Only what is asked for, never an empty value.
  assert.equal(
    listQuery({ ...NO_FILTERS, state: "OPERATIVO" }),
    "?state=OPERATIVO",
  );
});

test("web: a page is a list of assets and where the next one begins", async () => {
  const { readAssetPage } = await list();
  const some = (body) => ({ containers: [], ...body });
  assert.deepEqual(readAssetPage(some({ assets: [ASSET], nextCursor: null })), {
    assets: [ASSET],
    containers: [],
    nextCursor: null,
  });
  assert.deepEqual(readAssetPage(some({ assets: [], nextCursor: CURSOR })), {
    assets: [],
    containers: [],
    nextCursor: CURSOR,
  });
  for (const body of [
    undefined,
    null,
    [],
    "x",
    {},
    { assets: [ASSET], containers: [] },
    { assets: [ASSET], containers: [], nextCursor: undefined },
    { assets: [ASSET], containers: [], nextCursor: 7 },
    { assets: [ASSET], containers: [], nextCursor: "" },
    { assets: [ASSET], containers: [], nextCursor: ["x"] },
    { assets: {}, containers: [], nextCursor: null },
    { assets: [{ ...ASSET, id: 7 }], containers: [], nextCursor: null },
    { assets: [ASSET, null], containers: [], nextCursor: null },
    // The carts are part of the answer.
    { assets: [ASSET], nextCursor: null },
  ])
    assert.equal(readAssetPage(body), undefined, JSON.stringify(body));
});

const DATES = {
  acquiredFrom: "2020-02-29",
  acquiredTo: "2021-01-01",
  expiresFrom: "2026-01-01",
  expiresTo: "2026-12-31",
};

test("web: the dates of a list are in the address and in what is asked", async () => {
  const { addressOf, listQuery, readFilters, NO_FILTERS } = await list();
  const filters = { ...NO_FILTERS, ...DATES };
  const address = addressOf(filters);
  assert.equal(
    address.toString(),
    "adquirido-desde=2020-02-29&adquirido-hasta=2021-01-01&vence-desde=2026-01-01&vence-hasta=2026-12-31",
  );
  assert.deepEqual(readFilters(address), filters);
  assert.deepEqual(
    Object.fromEntries(new URLSearchParams(listQuery(filters))),
    DATES,
  );
});

test("web: dates that end before they begin are said before asking", async () => {
  const { filterProblems, NO_FILTERS } = await list();
  const problem = "La fecha «desde» no puede ser posterior a la fecha «hasta».";
  const of = (some) => filterProblems({ ...NO_FILTERS, ...some });
  assert.deepEqual(of({}), {});
  assert.deepEqual(of({ search: "a b c d e f g h i" }), {
    search: "Use hasta 8 palabras distintas.",
  });
  assert.deepEqual(of(DATES), {});
  assert.deepEqual(
    of({ expiresFrom: "2026-01-01", expiresTo: "2026-01-01" }),
    {},
  );
  assert.deepEqual(of({ expiresTo: "2026-01-01" }), {});
  assert.deepEqual(
    of({ acquiredFrom: "2026-01-02", acquiredTo: "2026-01-01" }),
    { acquired: problem },
  );
  assert.deepEqual(of({ expiresFrom: "2026-01-02", expiresTo: "2026-01-01" }), {
    expires: problem,
  });
});

test("web: a search the API would refuse is said before asking", async () => {
  const { searchProblem } = await list();
  const LENGTH = "Use hasta 100 caracteres.";
  const WORDS = "Use hasta 8 palabras distintas.";
  const CHARACTERS = "Hay caracteres que no se pueden buscar.";
  for (const fine of [
    "",
    "   ",
    "piton",
    "a".repeat(100),
    // Characters, not the units a string is counted in.
    "🔥".repeat(100),
    "a b c d e f g h",
    // The same word again is not another word, nor is it written differently.
    "a a a a a a a a a a",
    "Pitón piton PITÓN",
    "a\tb\nc\r\nd e",
  ])
    assert.equal(searchProblem(fine), undefined, JSON.stringify(fine));
  assert.equal(searchProblem(`${"a".repeat(98)} b `), undefined);
  for (const [wrong, problem] of [
    ["a".repeat(101), LENGTH],
    ["🔥".repeat(101), LENGTH],
    ["a b c d e f g h i", WORDS],
    ["a\u0000b", CHARACTERS],
    ["\u0007", CHARACTERS],
    ["a\u007fb", CHARACTERS],
    ["a\ud800b", CHARACTERS],
  ])
    assert.equal(searchProblem(wrong), problem, JSON.stringify(wrong));
});
