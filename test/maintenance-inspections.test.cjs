const test = require("node:test");
const assert = require("node:assert/strict");
const { Buffer } = require("node:buffer");
const {
  fakeDatabase,
  load,
  plain,
} = require("../scripts/fixtures/inventory-load.cjs");

const MODULE = "modules/mantenciones";
const { canonicalOrganizationId } = load("common/organization-scope.ts", {
  "../generated/prisma/client": { Prisma: {} },
});
const dates = load(`${MODULE}/dominio/dates.ts`);
const orderDomain = load(`${MODULE}/dominio/order.ts`, {
  "node:buffer": require("node:buffer"),
  "./dates": dates,
});
const domain = load(`${MODULE}/dominio/inspection.ts`, {
  "./order": orderDomain,
});
const refusals = load(`${MODULE}/aplicacion/refusals.ts`);

class NotAMaintenanceManager extends Error {}
class NotAnInspector extends Error {}

const reading = { id: canonicalOrganizationId };
const CATEGORY = "11111111-1111-4111-8111-111111111111";
const EMPTY_CATEGORY = "11111111-1111-4111-8111-111111111112";
const FOREIGN_CATEGORY = "11111111-1111-4111-8111-111111111113";
const ASSET = "22222222-2222-4222-8222-222222222221";
const UNCHECKED = "22222222-2222-4222-8222-222222222222";
const RETIRED = "22222222-2222-4222-8222-222222222223";
const DELETED = "22222222-2222-4222-8222-222222222224";
const FOREIGN = "22222222-2222-4222-8222-222222222225";
const OPERATION = "44444444-4444-4444-8444-444444444441";
const OTHER_OPERATION = "44444444-4444-4444-8444-444444444442";
const ITEMS = [
  { text: "Presión del cilindro", critical: true },
  { text: "Estado del arnés", critical: false },
  { text: "Válvula de seguridad", critical: true },
];
const NOW = new Date("2026-12-06T12:00:00.000Z");
const actor = { organizationId: "org-1", actorAccountId: "account-1" };

test("S3: a checklist is a list of 1 to 50 items, each a text and whether it is critical", () => {
  assert.deepEqual(
    plain(
      domain.readChecklist({
        items: [
          { text: "  Presión   del cilindro ", critical: true },
          { text: "Estado del arnés" },
          { text: "Válvula", critical: null, extra: 1 },
        ],
        version: 9,
      }),
    ),
    [
      { text: "Presión   del cilindro", critical: true },
      { text: "Estado del arnés", critical: false },
      { text: "Válvula", critical: false },
    ],
  );
  const fifty = Array.from({ length: 50 }, (_, index) => ({
    text: `Ítem ${index}`,
  }));
  assert.equal(domain.readChecklist({ items: fifty }).length, 50);
  assert.equal(
    domain.readChecklist({ items: [{ text: "x".repeat(200) }] }).length,
    1,
  );
});

test("S3: what a checklist cannot be made of is refused", () => {
  const item = { text: "Presión", critical: true };
  for (const sent of [
    {},
    { items: null },
    { items: "Presión" },
    { items: { text: "Presión" } },
    { items: [] },
    { items: Array.from({ length: 51 }, () => item) },
    { items: [null] },
    { items: ["Presión"] },
    { items: [[item]] },
    { items: [{ critical: true }] },
    { items: [{ text: 5 }] },
    { items: [{ text: "" }] },
    { items: [{ text: "   " }] },
    { items: [{ text: "x".repeat(201) }] },
    { items: [{ text: "Línea\u0000nula" }] },
    { items: [{ text: "​" }] },
    { items: [{ text: "Presión", critical: "yes" }] },
    { items: [{ text: "Presión", critical: 1 }] },
    { items: [item, { text: "x", critical: [] }] },
  ])
    assert.equal(domain.readChecklist(sent), null, JSON.stringify(sent));
});

test("S7.4: an inspection says which asset, which checklist version and one answer for each item", () => {
  assert.deepEqual(
    plain(
      domain.readInspection(
        {
          operationId: OPERATION.toUpperCase(),
          assetId: ASSET,
          version: 3,
          results: [
            { answer: "CUMPLE" },
            { answer: "NO_APLICA", note: "  No tiene  " },
            { answer: "NO_CUMPLE", note: "Pierde aire", extra: true },
          ],
          organizationId: "other",
        },
        reading,
      ),
    ),
    {
      operationId: OPERATION,
      assetId: ASSET,
      version: 3,
      answers: [
        { answer: "CUMPLE", note: null },
        { answer: "NO_APLICA", note: "No tiene" },
        { answer: "NO_CUMPLE", note: "Pierde aire" },
      ],
    },
  );
});

test('S7.4: "No cumple" requires a note, and what an inspection cannot be made of is refused', () => {
  const good = {
    operationId: OPERATION,
    assetId: ASSET,
    version: 1,
    results: [{ answer: "CUMPLE" }],
  };
  assert.notEqual(domain.readInspection(good, reading), null);
  for (const change of [
    { results: [{ answer: "NO_CUMPLE" }] },
    { results: [{ answer: "NO_CUMPLE", note: null }] },
    { results: [{ answer: "NO_CUMPLE", note: "   " }] },
    { results: [{ answer: "NO_CUMPLE", note: 5 }] },
    { results: [{ answer: "CUMPLE", note: 5 }] },
    { results: [{ answer: "CUMPLE", note: "x".repeat(501) }] },
    { results: [{ answer: "cumple" }] },
    { results: [{ answer: "MAYBE" }] },
    { results: [{}] },
    { results: [null] },
    { results: [] },
    { results: Array.from({ length: 51 }, () => ({ answer: "CUMPLE" })) },
    { results: "CUMPLE" },
    { results: undefined },
    { operationId: "not-an-id" },
    { operationId: undefined },
    { assetId: "not-an-id" },
    { assetId: undefined },
    { version: 0 },
    { version: -1 },
    { version: 1.5 },
    { version: "1" },
    { version: Number.MAX_SAFE_INTEGER + 1 },
    { version: undefined },
  ])
    assert.equal(
      domain.readInspection({ ...good, ...change }, reading),
      null,
      JSON.stringify(change),
    );
});

test("S4, I-08: an inspection fails only when a critical item is not met, and keeps a copy of the items of that day", () => {
  const answers = (...list) =>
    list.map((answer) => ({
      answer,
      note: answer === "NO_CUMPLE" ? "n" : null,
    }));
  const passed = domain.assess(
    ITEMS,
    answers("CUMPLE", "NO_CUMPLE", "NO_APLICA"),
  );
  // A failed item that is not critical is in the results and fails nothing.
  assert.equal(passed.outcome, "APROBADA");
  assert.deepEqual(plain(passed.failures), []);
  assert.deepEqual(plain(passed.results), [
    {
      text: "Presión del cilindro",
      critical: true,
      answer: "CUMPLE",
      note: null,
    },
    {
      text: "Estado del arnés",
      critical: false,
      answer: "NO_CUMPLE",
      note: "n",
    },
    {
      text: "Válvula de seguridad",
      critical: true,
      answer: "NO_APLICA",
      note: null,
    },
  ]);
  // A critical item that does not apply is not a failure either.
  const failed = domain.assess(
    ITEMS,
    answers("NO_CUMPLE", "CUMPLE", "NO_CUMPLE"),
  );
  assert.equal(failed.outcome, "REPROBADA");
  assert.deepEqual(plain(failed.failures), [
    "Presión del cilindro",
    "Válvula de seguridad",
  ]);
  // The answers are for another checklist than this one.
  assert.equal(domain.assess(ITEMS, answers("CUMPLE", "CUMPLE")), null);
  assert.equal(
    domain.assess(ITEMS, answers("CUMPLE", "CUMPLE", "CUMPLE", "CUMPLE")),
    null,
  );
});

test("S4: the reason of the corrective order names the items and is always a reason an order accepts", () => {
  assert.equal(
    domain.failureReason(["Presión del cilindro", "Válvula de seguridad"]),
    "Inspección reprobada. Ítems críticos que no cumplen: Presión del cilindro; Válvula de seguridad",
  );
  const long = domain.failureReason(
    Array.from({ length: 50 }, () => "x".repeat(200)),
  );
  assert.equal(Array.from(long).length, 500);
  assert.ok(long.endsWith("…"));
  assert.equal(orderDomain.reasonText(long), long);
});

test("S3, S7.4: what the database holds is read back as the application wrote it", () => {
  assert.deepEqual(
    plain(
      domain.storedItems([
        { text: "A", critical: true },
        { text: "B" },
        { critical: true },
        null,
        "C",
      ]),
    ),
    [
      { text: "A", critical: true },
      { text: "B", critical: false },
    ],
  );
  assert.deepEqual(plain(domain.storedItems(null)), []);
  assert.deepEqual(
    plain(
      domain.storedResults([
        { text: "A", critical: true, answer: "NO_CUMPLE", note: "n" },
        { text: "B", answer: "CUMPLE" },
        { text: "C", answer: "OTHER" },
      ]),
    ),
    [
      { text: "A", critical: true, answer: "NO_CUMPLE", note: "n" },
      { text: "B", critical: false, answer: "CUMPLE", note: null },
    ],
  );
  assert.deepEqual(plain(domain.storedResults({})), []);
});

test("S7.4: a list of inspections can be filtered by asset and continued from a cursor", () => {
  const cursor = orderDomain.encodeCursor(NOW, OPERATION);
  assert.deepEqual(plain(domain.readInspectionQuery({}, reading)), {});
  assert.deepEqual(
    plain(
      domain.readInspectionQuery(
        { assetId: ASSET.toUpperCase(), cursor, unknown: "x" },
        reading,
      ),
    ),
    { assetId: ASSET, cursor: { at: NOW.toISOString(), id: OPERATION } },
  );
  for (const sent of [
    { assetId: "x" },
    { assetId: ["a"] },
    { cursor: "x" },
    { cursor: [cursor] },
    { cursor: `${cursor}=` },
    { cursor: Buffer.from("[1,2]").toString("base64url") },
  ])
    assert.equal(
      domain.readInspectionQuery(sent, reading),
      null,
      JSON.stringify(sent),
    );
});

const asset = (id, record = {}, organizationId = "org-1") => ({
  id,
  organizationId,
  code: `C-${id.slice(-1)}`,
  name: `Asset ${id.slice(-1)}`,
  categoryId: CATEGORY,
  state: "OPERATIVO",
  deletedAt: null,
  ...record,
});

function service({ inspections = [], checklists, orders = [] } = {}) {
  const fake = fakeDatabase(
    {
      asset: [
        asset(ASSET),
        asset(UNCHECKED, { categoryId: EMPTY_CATEGORY }),
        asset(RETIRED, { state: "DE_BAJA" }),
        asset(DELETED, { deletedAt: new Date(0) }),
        asset(FOREIGN, {}, "org-2"),
      ],
      category: [
        { id: CATEGORY, organizationId: "org-1" },
        { id: EMPTY_CATEGORY, organizationId: "org-1" },
        { id: FOREIGN_CATEGORY, organizationId: "org-2" },
      ],
      checklist: checklists ?? [
        {
          id: "55555555-5555-4555-8555-555555555551",
          organizationId: "org-1",
          categoryId: CATEGORY,
          items: ITEMS,
          version: 3,
          updatedAt: NOW,
        },
        {
          id: "55555555-5555-4555-8555-555555555552",
          organizationId: "org-2",
          categoryId: FOREIGN_CATEGORY,
          items: ITEMS,
          version: 1,
          updatedAt: NOW,
        },
      ],
      inspection: inspections,
      workOrder: orders,
      user: [
        { id: "user-1", organizationId: "org-1", accountId: "account-1" },
        { id: "user-2", organizationId: "org-1", accountId: "account-2" },
      ],
      person: [
        {
          id: "p-1",
          organizationId: "org-1",
          userId: "user-1",
          name: "Ana Pérez",
        },
      ],
    },
    {
      inspection: () => ({ inspectedAt: new Date(NOW) }),
      workOrder: () => ({
        planId: null,
        status: "ABIERTA",
        doneOn: null,
        openedAt: new Date(NOW),
        closedAt: null,
        closedByAccountId: null,
      }),
      checklist: () => ({ updatedAt: new Date(NOW) }),
    },
  );
  const { log } = fake;
  const state = { role: "Operador", manages: true, inspects: true };
  const scope = {
    ...fake.modules["../../../common/organization-scope"],
    canonicalOrganizationId,
  };
  const organizaciones = {
    NotAMaintenanceManager,
    NotAnInspector,
    lockOrganization: async (_tx, organizationId) => {
      log.push(["lock", organizationId]);
    },
    assertStillManagesMaintenance: async () => {
      log.push(["recheck.manage"]);
      if (!state.manages) throw new NotAMaintenanceManager();
    },
    assertStillRecordsInspections: async (_tx, _organizationId, accountId) => {
      log.push(["recheck.inspect", accountId]);
      if (!state.inspects) throw new NotAnInspector();
      return { userId: "user-1", role: state.role };
    },
  };
  const records = load(`${MODULE}/aplicacion/records.ts`, {
    "../../../common/organization-scope": scope,
  });
  const shared = {
    ...fake.modules,
    "../../../common/clock": load("common/clock.ts"),
    "../../../common/queued": load("common/queued.ts"),
    "../../../common/organization-scope": scope,
    "../../organizaciones": organizaciones,
    "../../discrepancias": {
      ...load("modules/discrepancias/dominio/discrepancy.ts"),
      assertNotRefusedBefore: async () => {},
      keepForReview: async () => false,
    },
    "./refusals": refusals,
    "./records": records,
  };
  const ordersModule = {
    enterMaintenance: async (tx, assetId, current) => {
      if (current === "EN_MANTENCION") return current;
      await tx.asset.update({
        where: { id: assetId },
        data: { state: "EN_MANTENCION" },
        select: { id: true },
      });
      return "EN_MANTENCION";
    },
  };
  const checklistsModule = load(`${MODULE}/aplicacion/checklists.ts`, {
    ...shared,
    "../dominio/inspection": domain,
  });
  const inspectionsModule = load(`${MODULE}/aplicacion/inspections.ts`, {
    ...shared,
    "../dominio/inspection": domain,
    "../dominio/order": orderDomain,
    "./orders": ordersModule,
  });
  return { ...fake, ...checklistsModule, ...inspectionsModule, state, log };
}

const steps = (log) => log.map(([step]) => step);
const send = (record = {}) => ({
  operationId: OPERATION,
  assetId: ASSET,
  version: 3,
  results: [
    { answer: "CUMPLE" },
    { answer: "CUMPLE" },
    { answer: "NO_APLICA" },
  ],
  ...record,
});
const failing = (record = {}) =>
  send({
    results: [
      { answer: "NO_CUMPLE", note: "Pierde aire" },
      { answer: "CUMPLE" },
      { answer: "CUMPLE" },
    ],
    ...record,
  });
const refused = (reason) => (error) =>
  error instanceof refusals.MaintenanceRefused && error.reason === reason;

test("S7.4, S7.5: an inspection that meets what is critical is signed, kept and audited, and changes nothing else", async () => {
  const s = service();
  const view = await s.recordInspection(s.db, { ...actor, fields: send() });
  assert.deepEqual(plain(view), {
    id: view.id,
    assetId: ASSET,
    assetCode: "C-1",
    assetName: "Asset 1",
    outcome: "APROBADA",
    results: [
      {
        text: "Presión del cilindro",
        critical: true,
        answer: "CUMPLE",
        note: null,
      },
      {
        text: "Estado del arnés",
        critical: false,
        answer: "CUMPLE",
        note: null,
      },
      {
        text: "Válvula de seguridad",
        critical: true,
        answer: "NO_APLICA",
        note: null,
      },
    ],
    correctiveOrderId: null,
    signature: {
      role: "Operador",
      name: "Ana Pérez",
      signedAt: NOW.toISOString(),
    },
  });
  // Signed by the account of the session, with the role it has now.
  assert.deepEqual(plain(s.tables.inspection), [
    {
      id: view.id,
      organizationId: "org-1",
      operationId: OPERATION,
      assetId: ASSET,
      inspectorAccountId: "account-1",
      inspectorRole: "Operador",
      outcome: "APROBADA",
      results: plain(view.results),
      correctiveOrderId: null,
      inspectedAt: NOW.toISOString(),
    },
  ]);
  assert.deepEqual(s.tables.workOrder, []);
  assert.equal(s.tables.asset[0].state, "OPERATIVO");
  assert.deepEqual(s.audit, [
    {
      organizationId: "org-1",
      actorAccountId: "account-1",
      action: "inspection.recorded",
      entityId: view.id,
      after: { assetId: ASSET, outcome: "APROBADA", correctiveOrderId: null },
    },
  ]);
  // The organization is locked and the permission checked again before writing.
  assert.deepEqual(steps(s.log).slice(0, 3), [
    "lock",
    "recheck.inspect",
    "inspection.findFirst",
  ]);
  assert.ok(
    steps(s.log).indexOf("recheck.inspect") <
      steps(s.log).indexOf("inspection.create"),
  );
});

test("S4, I-08: a critical item that is not met puts the asset in maintenance and opens a corrective order, in the same operation", async () => {
  const s = service();
  const view = await s.recordInspection(s.db, { ...actor, fields: failing() });
  assert.equal(view.outcome, "REPROBADA");
  const [order] = s.tables.workOrder;
  assert.deepEqual(
    plain({
      assetId: order.assetId,
      kind: order.kind,
      planId: order.planId ?? null,
      reason: order.reason,
      openedByAccountId: order.openedByAccountId,
      status: order.status,
    }),
    {
      assetId: ASSET,
      kind: "CORRECTIVA",
      planId: null,
      reason:
        "Inspección reprobada. Ítems críticos que no cumplen: Presión del cilindro",
      openedByAccountId: "account-1",
      status: "ABIERTA",
    },
  );
  assert.equal(view.correctiveOrderId, order.id);
  assert.equal(s.tables.inspection[0].correctiveOrderId, order.id);
  assert.equal(s.tables.asset[0].state, "EN_MANTENCION");
  // The order is made before the inspection that names it, and both are audited
  // with identifiers only: no note, no text.
  assert.ok(
    steps(s.log).indexOf("workOrder.create") <
      steps(s.log).indexOf("inspection.create"),
  );
  assert.deepEqual(s.audit, [
    {
      organizationId: "org-1",
      actorAccountId: "account-1",
      action: "inspection.recorded",
      entityId: view.id,
      after: {
        assetId: ASSET,
        outcome: "REPROBADA",
        correctiveOrderId: order.id,
      },
    },
    {
      organizationId: "org-1",
      actorAccountId: "account-1",
      action: "work_order.opened",
      entityId: order.id,
      after: {
        assetId: ASSET,
        kind: "CORRECTIVA",
        planId: null,
        assetState: "EN_MANTENCION",
      },
    },
  ]);
  assert.equal(JSON.stringify(s.audit).includes("Pierde aire"), false);
});

test("S4: an asset already in maintenance gets its corrective order too, and stays in maintenance", async () => {
  const s = service();
  s.tables.asset[0].state = "EN_MANTENCION";
  const view = await s.recordInspection(s.db, { ...actor, fields: failing() });
  assert.equal(s.tables.workOrder.length, 1);
  assert.equal(view.correctiveOrderId, s.tables.workOrder[0].id);
  assert.equal(s.tables.asset[0].state, "EN_MANTENCION");
});

test("S7.4: what is not met in a way that is not critical is kept and opens nothing", async () => {
  const s = service();
  const view = await s.recordInspection(s.db, {
    ...actor,
    fields: send({
      results: [
        { answer: "CUMPLE" },
        { answer: "NO_CUMPLE", note: "Cinta gastada" },
        { answer: "CUMPLE" },
      ],
    }),
  });
  assert.equal(view.outcome, "APROBADA");
  assert.equal(view.results[1].answer, "NO_CUMPLE");
  assert.equal(view.results[1].note, "Cinta gastada");
  assert.deepEqual(s.tables.workOrder, []);
  assert.equal(s.tables.asset[0].state, "OPERATIVO");
});

test("S7.4: it is refused, and nothing is written, when the request cannot be an inspection or the asset cannot be inspected", async () => {
  const cases = [
    [send({ assetId: UNCHECKED }), refused("no_checklist")],
    [send({ version: 2 }), refused("checklist_changed")],
    [send({ version: 4 }), refused("checklist_changed")],
    [send({ assetId: RETIRED }), refused("asset_decommissioned")],
    [
      send({ assetId: DELETED }),
      (e) => e instanceof refusals.MaintenanceAssetNotFound,
    ],
    [
      send({ assetId: FOREIGN }),
      (e) => e instanceof refusals.MaintenanceAssetNotFound,
    ],
    [
      send({ results: [{ answer: "CUMPLE" }] }),
      (e) => e instanceof refusals.InvalidMaintenance,
    ],
    [
      send({
        results: [
          { answer: "NO_CUMPLE" },
          { answer: "CUMPLE" },
          { answer: "CUMPLE" },
        ],
      }),
      (e) => e instanceof refusals.InvalidMaintenance,
    ],
    [{}, (e) => e instanceof refusals.InvalidMaintenance],
  ];
  for (const [fields, check] of cases) {
    const s = service();
    await assert.rejects(
      s.recordInspection(s.db, { ...actor, fields }),
      check,
      JSON.stringify(fields),
    );
    assert.deepEqual(s.tables.inspection, []);
    assert.deepEqual(s.tables.workOrder, []);
    assert.deepEqual(s.audit, []);
    assert.equal(s.tables.asset[0].state, "OPERATIVO");
  }
});

test("S7.5: who lost the permission after being authorized cannot sign", async () => {
  const s = service();
  s.state.inspects = false;
  await assert.rejects(
    s.recordInspection(s.db, { ...actor, fields: failing() }),
    (error) => error instanceof NotAnInspector,
  );
  assert.deepEqual(steps(s.log), ["lock", "recheck.inspect"]);
  assert.deepEqual(s.tables.inspection, []);
  assert.deepEqual(s.tables.workOrder, []);
  assert.equal(s.tables.asset[0].state, "OPERATIVO");
});

test("S7.5: the role that signs is the one the account has when it signs, and the name is the one read, not a copy", async () => {
  const s = service();
  s.state.role = "EncargadoMaterial";
  const view = await s.recordInspection(s.db, { ...actor, fields: send() });
  assert.equal(view.signature.role, "EncargadoMaterial");
  assert.equal(s.tables.inspection[0].inspectorRole, "EncargadoMaterial");
  assert.equal("inspectorName" in s.tables.inspection[0], false);
  // Without a person linked to the account there is no name to show.
  const other = service();
  const second = await other.recordInspection(other.db, {
    organizationId: "org-1",
    actorAccountId: "account-2",
    fields: send(),
  });
  assert.equal(second.signature.name, null);
  assert.equal(other.tables.inspection[0].inspectorAccountId, "account-2");
  // The person is erased later: the signature keeps the role and the time.
  s.tables.person.length = 0;
  const [listed] = (await s.listInspections(s.db, "org-1")).inspections;
  assert.deepEqual(plain(listed.signature), {
    role: "EncargadoMaterial",
    name: null,
    signedAt: NOW.toISOString(),
  });
});

test("S7.4: a retry with the same operation is the same inspection and makes no second order", async () => {
  const s = service();
  const first = await s.recordInspection(s.db, { ...actor, fields: failing() });
  const again = await s.recordInspection(s.db, { ...actor, fields: failing() });
  assert.deepEqual(plain(again), plain(first));
  assert.equal(s.tables.inspection.length, 1);
  assert.equal(s.tables.workOrder.length, 1);
  assert.equal(s.audit.length, 2);
  // It finds the first even if the checklist changed since.
  s.tables.checklist[0].version = 4;
  assert.deepEqual(
    plain(await s.recordInspection(s.db, { ...actor, fields: failing() })),
    plain(first),
  );
  // Another asset or another account cannot take the identifier over.
  await assert.rejects(
    s.recordInspection(s.db, {
      ...actor,
      fields: failing({ assetId: UNCHECKED }),
    }),
    refused("operation_reused"),
  );
  await assert.rejects(
    s.recordInspection(s.db, {
      organizationId: "org-1",
      actorAccountId: "account-2",
      fields: failing(),
    }),
    refused("operation_reused"),
  );
  // Another operation is another inspection.
  await s.recordInspection(s.db, {
    ...actor,
    fields: failing({ operationId: OTHER_OPERATION, version: 4 }),
  });
  assert.equal(s.tables.inspection.length, 2);
  assert.equal(s.tables.workOrder.length, 2);
});

test("S3: the checklist of a category is set, then replaced as a whole with the version one higher", async () => {
  const s = service({ checklists: [] });
  const first = await s.replaceChecklist(s.db, {
    ...actor,
    categoryId: CATEGORY,
    fields: {
      items: [{ text: " Presión ", critical: true }, { text: "Arnés" }],
    },
  });
  assert.deepEqual(plain(first), {
    categoryId: CATEGORY,
    version: 1,
    items: [
      { text: "Presión", critical: true },
      { text: "Arnés", critical: false },
    ],
    updatedAt: NOW.toISOString(),
  });
  const second = await s.replaceChecklist(s.db, {
    ...actor,
    categoryId: CATEGORY,
    fields: { items: [{ text: "Solo uno" }] },
  });
  assert.equal(second.version, 2);
  assert.deepEqual(plain(second.items), [
    { text: "Solo uno", critical: false },
  ]);
  assert.equal(s.tables.checklist.length, 1);
  // Counts only: the texts are free text.
  assert.deepEqual(
    s.audit.map(({ action, after }) => [action, after]),
    [
      [
        "checklist.replaced",
        { categoryId: CATEGORY, version: 1, items: 2, criticalItems: 1 },
      ],
      [
        "checklist.replaced",
        { categoryId: CATEGORY, version: 2, items: 1, criticalItems: 0 },
      ],
    ],
  );
  assert.equal(JSON.stringify(s.audit).includes("Presión"), false);
  assert.deepEqual(
    plain(await s.getChecklist(s.db, "org-1", CATEGORY)),
    plain(second),
  );
});

test("S3: a category without a checklist answers null, and a category that is not the organization's is not found", async () => {
  const s = service();
  assert.equal(await s.getChecklist(s.db, "org-1", EMPTY_CATEGORY), null);
  await assert.rejects(
    s.getChecklist(s.db, "org-1", FOREIGN_CATEGORY),
    (e) => e instanceof refusals.MaintenanceCategoryNotFound,
  );
  await assert.rejects(
    s.replaceChecklist(s.db, {
      ...actor,
      categoryId: FOREIGN_CATEGORY,
      fields: { items: [{ text: "x" }] },
    }),
    (e) => e instanceof refusals.MaintenanceCategoryNotFound,
  );
  await assert.rejects(
    s.replaceChecklist(s.db, {
      ...actor,
      categoryId: CATEGORY,
      fields: { items: [] },
    }),
    (e) => e instanceof refusals.InvalidMaintenance,
  );
  assert.equal(s.tables.checklist.length, 2);
  assert.equal(s.tables.checklist[0].version, 3);
});

test("S3, S8: who lost the permission to manage maintenance cannot replace a checklist", async () => {
  const s = service();
  s.state.manages = false;
  await assert.rejects(
    s.replaceChecklist(s.db, {
      ...actor,
      categoryId: CATEGORY,
      fields: { items: [{ text: "x" }] },
    }),
    (error) => error instanceof NotAMaintenanceManager,
  );
  assert.equal(s.tables.checklist[0].version, 3);
  assert.deepEqual(s.audit, []);
});

test("S7.4: an inspection is read by its identifier, and only inside its organization", async () => {
  const s = service();
  const view = await s.recordInspection(s.db, { ...actor, fields: send() });
  assert.deepEqual(
    plain(await s.readInspection(s.db, "org-1", view.id)),
    plain(view),
  );
  await assert.rejects(
    s.readInspection(s.db, "org-2", view.id),
    (e) => e instanceof refusals.InspectionNotFound,
  );
  await assert.rejects(
    s.listInspections(s.db, "org-1", { assetId: "x" }),
    (e) => e instanceof refusals.InvalidMaintenance,
  );
});
