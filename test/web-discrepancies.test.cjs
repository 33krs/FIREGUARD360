const test = require("node:test");
const assert = require("node:assert/strict");
const { load } = require("../scripts/fixtures/inventory-load.cjs");

const discrepancies = () =>
  import("../apps/web/src/inventory/discrepancies/discrepancy.ts");
const paths = () => import("../apps/web/src/inventory/paths.ts");

const ENTRY = {
  id: "d-1",
  kind: "assignment",
  asset: { id: "a-1", code: "SYNC-3", name: "Equipo" },
  reason: "The asset is already assigned",
  occurredAt: "2026-12-20T12:00:00.000Z",
  receivedAt: "2026-12-20T14:00:00.000Z",
  by: { name: "Ana Pérez", role: "Operador" },
  asked: {
    person: "José Núñez",
    destination: null,
    dueOn: "2026-12-24",
    note: "Turno de noche",
    results: null,
  },
};
const INSPECTION = {
  ...ENTRY,
  id: "d-2",
  kind: "inspection",
  by: { name: null, role: "Operador" },
  asked: {
    person: null,
    destination: null,
    dueOn: null,
    note: null,
    results: [
      { text: "Sin daños", answer: "NO_CUMPLE", note: "Trizado" },
      { text: null, answer: "CUMPLE", note: null },
    ],
  },
};

test("web: what is to be reviewed has its own address in Spanish", async () => {
  const { inventoryPaths } = await paths();
  assert.equal(
    inventoryPaths("o-1").discrepancies,
    "/organizaciones/o-1/por-revisar",
  );
});

test("web: what is to be reviewed is read whole, or refused", async () => {
  const { readDiscrepancies } = await discrepancies();
  assert.deepEqual(readDiscrepancies({ discrepancies: [ENTRY, INSPECTION] }), [
    ENTRY,
    INSPECTION,
  ]);
  assert.deepEqual(readDiscrepancies({ discrepancies: [] }), []);
  for (const body of [
    undefined,
    null,
    "<!doctype html>",
    {},
    { discrepancies: {} },
    { discrepancies: [null] },
  ])
    assert.equal(readDiscrepancies(body), undefined, JSON.stringify(body));
  for (const wrong of [
    { id: 1 },
    { kind: "transfer" },
    { reason: undefined },
    { occurredAt: null },
    { receivedAt: 3 },
    { asset: null },
    { asset: { id: "a-1", code: "x" } },
    { by: { name: 4, role: "Operador" } },
    { by: { name: null } },
    { asked: null },
    { asked: { ...ENTRY.asked, person: 1 } },
    { asked: { ...ENTRY.asked, note: undefined } },
    { asked: { ...ENTRY.asked, results: {} } },
    { asked: { ...ENTRY.asked, results: [{ answer: "CUMPLE" }] } },
  ])
    assert.equal(
      readDiscrepancies({ discrepancies: [{ ...ENTRY, ...wrong }] }),
      undefined,
      JSON.stringify(wrong),
    );
});

test("web: who did it is named, or said by role", async () => {
  const { authorText } = await discrepancies();
  assert.equal(authorText(ENTRY.by), "Ana Pérez (Operador)");
  assert.equal(
    authorText({ name: null, role: "EncargadoMaterial" }),
    "Una cuenta sin persona vinculada (Encargado de material)",
  );
});

test("web: every reason the API keeps has its own words", async () => {
  const { reasonText } = await discrepancies();
  const movement = load("modules/movimientos/dominio/movement.ts");
  const maintenance = load("modules/mantenciones/aplicacion/refusals.ts");
  const kept = load("modules/discrepancias/dominio/discrepancy.ts");
  const carts = await import("../packages/shared/src/utils/refusals.ts");
  const reasons = [
    ...Object.values(movement.REFUSALS),
    ...Object.values(kept.GONE),
    carts.NOT_A_CART_REASON,
    carts.NOT_CONTAINABLE_REASON,
    maintenance.REFUSALS.ASSET_DECOMMISSIONED.message,
    maintenance.REFUSALS.NO_CHECKLIST.message,
    maintenance.REFUSALS.CHECKLIST_CHANGED.message,
  ];
  const unknown = reasonText("something new");
  assert.equal(unknown, "El sistema no lo pudo aplicar.");
  const told = reasons.map(reasonText);
  assert.ok(!told.includes(unknown), JSON.stringify(reasons));
  assert.equal(new Set(told).size, told.length);
});
