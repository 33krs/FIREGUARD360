// The web's side of the valuation (S2, S6.1): how the answers are read and
// worded, and where the screen lives.
const test = require("node:test");
const assert = require("node:assert/strict");
const valuation = () => import("../apps/web/src/reports/valuation.ts");

const ORG = "11111111-1111-4111-8111-111111111111";

test("an answer is read only when it is a valuation", async () => {
  const { readAssetValue, readInventoryValue } = await valuation();
  const total = { total: 5, valued: 1, withoutData: 0 };
  assert.deepEqual(readInventoryValue({ valuation: total }), total);
  assert.equal(readInventoryValue({}), undefined);
  assert.equal(
    readInventoryValue({ valuation: { ...total, total: "5" } }),
    undefined,
  );
  assert.deepEqual(readAssetValue({ valuation: { currentValue: 7 } }), {
    currentValue: 7,
  });
  assert.deepEqual(readAssetValue({ valuation: { currentValue: null } }), {
    currentValue: null,
  });
  assert.equal(readAssetValue({ valuation: {} }), undefined);
});

test("what has no value says so, and the total says what it leaves out", async () => {
  const { formatValue, countText } = await valuation();
  const { formatClp } = await import("@fireguard/shared").catch(
    () => import("../packages/shared/src/index.ts"),
  );
  assert.equal(formatValue(null), "Sin datos");
  assert.equal(formatValue(19990), formatClp(19990));
  assert.equal(
    countText({ total: 1, valued: 1, withoutData: 0 }),
    "Suma 1 activo.",
  );
  assert.equal(
    countText({ total: 1, valued: 2, withoutData: 1 }),
    "Suma 2 activos. 1 activo quedó afuera por falta de datos.",
  );
  assert.equal(
    countText({ total: 0, valued: 0, withoutData: 3 }),
    "Suma 0 activos. 3 activos quedaron afuera por falta de datos.",
  );
});

test("the reports are a screen of the organization, read under its inventory", async () => {
  const { inventoryPaths } = await import("../apps/web/src/inventory/paths.ts");
  assert.equal(inventoryPaths(ORG).reports, `/organizaciones/${ORG}/reportes`);
  const { inventoryKey } =
    await import("../apps/web/src/inventory/inventory-store.ts");
  const { assetValueQuery, inventoryValueQuery } =
    await import("../apps/web/src/reports/valuation-store.ts");
  for (const { queryKey } of [
    inventoryValueQuery(ORG),
    assetValueQuery(ORG, "a"),
  ])
    assert.deepEqual(queryKey.slice(0, 2), inventoryKey(ORG));
});
