// The web's side of the inbox of alerts (S4, S6.6): how what the API answers is
// read, how it is grouped and worded, and where it lives.
const test = require("node:test");
const assert = require("node:assert/strict");
const alerts = () => import("../apps/web/src/alerts/alerts.ts");
const assets = () => import("../apps/web/src/inventory/assets/asset.ts");
const paths = () => import("../apps/web/src/inventory/paths.ts");

const ORG = "11111111-1111-4111-8111-111111111111";

const ALERT = {
  kind: "MANTENCION",
  stage: "DIAS_7",
  assetId: "33333333-3333-4333-8333-333333333333",
  assetCode: "ERA-01",
  assetName: "Equipo respirador",
  subjectId: "44444444-4444-4444-8444-444444444444",
  referenceOn: "2026-12-30",
  planName: "Prueba hidrostática",
};
const of = (kind, fields = {}) => ({
  ...ALERT,
  kind,
  planName: null,
  ...fields,
});

test("an answer is read only when every alert is what it should be", async () => {
  const { readAlerts } = await alerts();
  assert.deepEqual(readAlerts({ alerts: [ALERT] }), [ALERT]);
  assert.deepEqual(readAlerts({ alerts: [] }), []);
  for (const wrong of [
    {},
    { alerts: "none" },
    { alerts: [{ ...ALERT, kind: "OTRA" }] },
    { alerts: [{ ...ALERT, assetCode: undefined }] },
    { alerts: [{ ...ALERT, planName: 3 }] },
  ])
    assert.equal(readAlerts(wrong), undefined);
});

test("alerts are grouped by what happened, failures first", async () => {
  const { alertSections } = await alerts();
  const loan = of("PRESTAMO");
  const failure = of("INSPECCION");
  const expiry = of("VENCIMIENTO");
  assert.deepEqual(
    alertSections([loan, expiry, ALERT, failure]).map(({ title, items }) => [
      title,
      items,
    ]),
    [
      ["Inspecciones con falla crítica", [failure]],
      ["Mantenciones", [ALERT]],
      ["Activos por vencer o vencidos", [expiry]],
      ["Préstamos no devueltos", [loan]],
    ],
  );
  assert.deepEqual(
    alertSections([loan]).map(({ title }) => title),
    ["Préstamos no devueltos"],
  );
});

test("each alert says what happened and on what day", async () => {
  const { alertText } = await alerts();
  const { formatDay } = await assets();
  const on = formatDay(ALERT.referenceOn);
  assert.equal(alertText(ALERT), `Vence el ${on}`);
  assert.equal(
    alertText(of("VENCIMIENTO", { stage: "VENCIDO" })),
    `Venció el ${on}`,
  );
  assert.equal(alertText(of("PRESTAMO")), `Debía devolverse el ${on}`);
  assert.equal(alertText(of("INSPECCION")), `Falló la inspección del ${on}`);
});

test("the inbox is a screen of the organization, read under its inventory", async () => {
  const { inventoryPaths } = await paths();
  assert.equal(inventoryPaths(ORG).alerts, `/organizaciones/${ORG}/avisos`);
  const { alertsQuery } =
    await import("../apps/web/src/alerts/alerts-store.ts");
  const { inventoryKey } =
    await import("../apps/web/src/inventory/inventory-store.ts");
  const { queryKey } = alertsQuery(ORG);
  assert.deepEqual(queryKey, [...inventoryKey(ORG), "alerts"]);
});
