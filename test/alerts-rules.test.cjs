const test = require("node:test");
const assert = require("node:assert/strict");
const { load, plain } = require("../scripts/fixtures/inventory-load.cjs");

const { alertsOn, stageFor } = load("modules/alertas/dominio/alerts.ts");
const { runDayAt } = load("modules/alertas/dominio/schedule.ts");

const TODAY = "2026-12-24";
const sources = (fields = {}) => ({
  maintenance: [],
  expiries: [],
  loans: [],
  failures: [],
  ...fields,
});

test("S6.3: the warning of 30, 15 and 7 days is a window, so a missed day loses nothing", () => {
  const cases = [
    ["2027-01-24", null],
    ["2027-01-23", "DIAS_30"],
    ["2027-01-09", "DIAS_30"],
    ["2027-01-08", "DIAS_15"],
    ["2027-01-01", "DIAS_15"],
    ["2026-12-31", "DIAS_7"],
    ["2026-12-24", "DIAS_7"],
    ["2026-12-23", "VENCIDO"],
    ["2025-01-01", "VENCIDO"],
  ];
  for (const [day, stage] of cases)
    assert.equal(stageFor(day, TODAY), stage, day);
});

test("S2: maintenance and expiry warn in their window, and say the day they are about", () => {
  const alerts = alertsOn(
    sources({
      maintenance: [
        { planId: "p1", assetId: "a", dueOn: "2027-01-23" },
        { planId: "p2", assetId: "b", dueOn: "2027-06-01" },
      ],
      expiries: [
        { assetId: "c", expiresOn: "2026-12-01" },
        { assetId: "d", expiresOn: "2027-06-01" },
      ],
    }),
    TODAY,
  );
  assert.deepEqual(plain(alerts), [
    {
      kind: "MANTENCION",
      stage: "DIAS_30",
      assetId: "a",
      subjectId: "p1",
      referenceOn: "2027-01-23",
    },
    {
      kind: "VENCIMIENTO",
      stage: "VENCIDO",
      assetId: "c",
      subjectId: "c",
      referenceOn: "2026-12-01",
    },
  ]);
});

test("S6.4: two plans of one asset that fall due the same day are two alerts", () => {
  const alerts = alertsOn(
    sources({
      maintenance: [
        { planId: "p1", assetId: "a", dueOn: "2026-12-30" },
        { planId: "p2", assetId: "a", dueOn: "2026-12-30" },
      ],
    }),
    TODAY,
  );
  assert.deepEqual(plain(alerts.map(({ subjectId }) => subjectId)), [
    "p1",
    "p2",
  ]);
});

test("S2, S7: a loan warns once it is past its day, and not on the day itself", () => {
  const loans = [
    { assignmentId: "l1", assetId: "a", dueOn: TODAY },
    { assignmentId: "l2", assetId: "b", dueOn: "2026-12-23" },
  ];
  assert.deepEqual(plain(alertsOn(sources({ loans }), TODAY)), [
    {
      kind: "PRESTAMO",
      stage: "VENCIDO",
      assetId: "b",
      subjectId: "l2",
      referenceOn: "2026-12-23",
    },
  ]);
});

test("S6.1: a failed critical inspection warns at the next run", () => {
  const failures = [
    { inspectionId: "i1", assetId: "a", inspectedOn: "2026-12-23" },
  ];
  assert.deepEqual(plain(alertsOn(sources({ failures }), TODAY)), [
    {
      kind: "INSPECCION",
      stage: "INMEDIATA",
      assetId: "a",
      subjectId: "i1",
      referenceOn: "2026-12-23",
    },
  ]);
});

test("U-06, S3: the same cause gives the same alert on the following days of its window", () => {
  const maintenance = [{ planId: "p1", assetId: "a", dueOn: "2027-01-23" }];
  assert.deepEqual(
    plain(alertsOn(sources({ maintenance }), "2026-12-25")),
    plain(alertsOn(sources({ maintenance }), TODAY)),
  );
});

test("U-04: the run of a day starts at 07:00 in Santiago, in summer and in winter", () => {
  const cases = [
    // Summer time, UTC-3.
    ["2026-12-24T09:59:59Z", null],
    ["2026-12-24T10:00:00Z", "2026-12-24"],
    // Winter time, UTC-4.
    ["2026-06-24T10:59:59Z", null],
    ["2026-06-24T11:00:00Z", "2026-06-24"],
    // Late in the evening it is still the same day there.
    ["2026-12-25T02:59:00Z", "2026-12-24"],
    // After midnight there, the next run has not started.
    ["2026-12-25T03:00:00Z", null],
  ];
  for (const [instant, day] of cases)
    assert.equal(runDayAt(new Date(instant)), day, instant);
});
