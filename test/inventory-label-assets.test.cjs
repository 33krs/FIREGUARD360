const test = require("node:test");
const assert = require("node:assert/strict");
const {
  fakeDatabase,
  load,
  plain,
} = require("../scripts/fixtures/inventory-load.cjs");

class AssetNotFound extends Error {}
class AssetDecommissioned extends Error {}
class PlaceNotFound extends Error {}

const asset = (id, fields = {}) => ({
  id,
  organizationId: "org-1",
  code: id.toUpperCase(),
  name: `Activo ${id}`,
  qrToken: `token-${id}`,
  state: "OPERATIVO",
  placeId: "room",
  containerId: null,
  deletedAt: null,
  ...fields,
});

/** What assets.ts offers here: a place with what is inside it, and its carts. */
function service(assets) {
  const fake = fakeDatabase({ asset: assets });
  const places = { hall: ["hall", "room"], room: ["room"], empty: ["empty"] };
  const { listAssetsForLabels } = load(
    "modules/inventario/aplicacion/label-assets.ts",
    {
      ...fake.modules,
      "../../organizaciones": { PlaceNotFound },
      "./assets": {
        AssetNotFound,
        AssetDecommissioned,
        placeAndInside: async (_tx, placeId) => places[placeId] ?? [],
        cartsIn: async (_tx, found) => (found.includes("room") ? ["cart"] : []),
      },
    },
  );
  const read = async (selection, organizationId = "org-1") =>
    plain(await listAssetsForLabels(fake.db, organizationId, selection, 500));
  return { ...fake, read, listAssetsForLabels };
}

const codes = (rows) => rows.map(({ code }) => code).sort();

const stock = () => [
  asset("cart"),
  asset("hose", { placeId: null, containerId: "cart" }),
  asset("retired-hose", {
    placeId: null,
    containerId: "cart",
    state: "DE_BAJA",
  }),
  asset("gone-hose", {
    placeId: null,
    containerId: "cart",
    deletedAt: "2026-01-01",
  }),
  asset("helmet", { placeId: "hall", state: "EN_MANTENCION" }),
  asset("old", { state: "DE_BAJA" }),
  asset("gone", { deletedAt: "2026-01-01" }),
  asset("elsewhere", { placeId: "yard" }),
  asset("foreign", { organizationId: "org-2" }),
];

test("labels: named assets come with their code, name and token only", async () => {
  const { read } = service(stock());
  assert.deepEqual(await read({ assetIds: ["helmet", "elsewhere"] }), [
    { code: "HELMET", name: "Activo helmet", qrToken: "token-helmet" },
    { code: "ELSEWHERE", name: "Activo elsewhere", qrToken: "token-elsewhere" },
  ]);
});

test("labels: a named asset that is not there refuses the whole sheet", async () => {
  const { read } = service(stock());
  for (const missing of ["unknown", "gone", "foreign"])
    await assert.rejects(
      read({ assetIds: ["helmet", missing] }),
      AssetNotFound,
      missing,
    );
  await assert.rejects(
    read({ assetIds: ["helmet", "old"] }),
    (error) =>
      error instanceof AssetDecommissioned &&
      error.message === "A decommissioned asset has no label",
  );
  // Missing is said before retired: nothing tells that another one exists.
  await assert.rejects(read({ assetIds: ["old", "foreign"] }), AssetNotFound);
});

test("labels: a place has the places inside it and what their carts hold", async () => {
  const { read } = service(stock());
  assert.deepEqual(codes(await read({ placeId: "hall" })), [
    "CART",
    "HELMET",
    "HOSE",
  ]);
  assert.deepEqual(codes(await read({ placeId: "room" })), ["CART", "HOSE"]);
  assert.deepEqual(await read({ placeId: "empty" }), []);
  await assert.rejects(read({ placeId: "unknown" }), PlaceNotFound);
});

test("labels: a cart has only what is inside it, without the retired", async () => {
  const { read } = service(stock());
  assert.deepEqual(codes(await read({ containerId: "cart" })), ["HOSE"]);
  // An asset that holds nothing has nothing to label.
  assert.deepEqual(await read({ containerId: "helmet" }), []);
  for (const missing of ["unknown", "gone", "foreign"])
    await assert.rejects(
      read({ containerId: missing }),
      AssetNotFound,
      missing,
    );
});

test("labels: one more than the limit is read, enough to tell there are too many", async () => {
  const { listAssetsForLabels, db, log } = service(stock());
  await listAssetsForLabels(db, "org-1", { placeId: "room" }, 2);
  await listAssetsForLabels(db, "org-1", { containerId: "cart" }, 2);
  assert.deepEqual(
    log
      .filter(([call]) => call === "asset.findMany")
      .map(([, sent]) => sent.take),
    [3, 3],
  );
});
