// The web's side of checklists and inspections (S3, S4, S7.4, S7.5, S8): who is
// offered them, how what the API answers is read, what the forms send, and what
// a person is told when something is refused.
const test = require("node:test");
const assert = require("node:assert/strict");
const { createRequire } = require("node:module");
const { load } = require("../scripts/fixtures/inventory-load.cjs");

const { Response } = globalThis;

// The web's own copy, as its code gets it.
const { QueryClient } = createRequire(
  require.resolve("../apps/web/package.json"),
)("@tanstack/react-query");

const organizations = () =>
  import("../apps/web/src/organizations/organizations.ts");
const paths = () => import("../apps/web/src/inventory/paths.ts");
const checklists = () => import("../apps/web/src/maintenance/checklist.ts");
const inspections = () => import("../apps/web/src/maintenance/inspection.ts");
const store = () => import("../apps/web/src/maintenance/maintenance-store.ts");
const messages = () => import("../apps/web/src/maintenance/messages.ts");
const http = () => import("../apps/web/src/api/http.ts");
const session = () => import("../apps/web/src/session/session.ts");

const ORG = "11111111-1111-4111-8111-111111111111";
const CATEGORY = "22222222-2222-4222-8222-222222222222";
const ASSET = "33333333-3333-4333-8333-333333333333";
const INSPECTION_ID = "66666666-6666-4666-8666-666666666666";
const ORDER_ID = "55555555-5555-4555-8555-555555555555";
const OPERATION = "77777777-7777-4777-8777-777777777777";
const ROUTE = `/api/v1/organizations/${ORG}/maintenance`;
const ANA = {
  account: { id: "a-1", email: "ana@example.test" },
  organizations: [{ id: ORG, name: "Primera", role: "Operador" }],
};

const json = (status, body) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

const CHECKLIST = {
  categoryId: CATEGORY,
  version: 3,
  items: [
    { text: "Presión del cilindro", critical: true },
    { text: "Estado del arnés", critical: false },
  ],
  updatedAt: "2026-12-06T10:00:00.000Z",
};

const INSPECTION = {
  id: INSPECTION_ID,
  assetId: ASSET,
  assetCode: "ERA-01",
  assetName: "Equipo respirador",
  outcome: "REPROBADA",
  results: [
    {
      text: "Presión del cilindro",
      critical: true,
      answer: "NO_CUMPLE",
      note: "Marca 150 bar",
    },
    { text: "Estado del arnés", critical: false, answer: "CUMPLE", note: null },
  ],
  correctiveOrderId: ORDER_ID,
  signature: {
    role: "Operador",
    name: "Ana Pérez",
    signedAt: "2026-12-06T12:30:00.000Z",
  },
};

/** What a person typed, by field; the rest is empty. */
const typed = (fields) => (name) => fields[name] ?? "";

/** Signed in as Ana; every other request gets what `reply` gives. */
function server(t, reply) {
  const asked = [];
  t.mock.method(globalThis, "fetch", async (route, init = {}) => {
    if (route === "/api/v1/session") return json(200, ANA);
    asked.push({ route: `${init.method ?? "GET"} ${route}`, init });
    return reply(route, init);
  });
  return asked;
}

/** A client that shows Ana's session, as the screens do. */
async function showingAna() {
  const client = new QueryClient();
  const { sessionQuery } =
    await import("../apps/web/src/session/session-store.ts");
  await client.fetchQuery(sessionQuery);
  return client;
}

test("web inspections: whoever records movements inspects, and who manages maintenance keeps the checklists", async () => {
  const { canRecordInspections, canManageMaintenance } = await organizations();
  for (const role of ["Administrador", "EncargadoMaterial", "Operador"])
    assert.equal(canRecordInspections(role), true, role);
  for (const role of ["Consulta", "", "Otro"])
    assert.equal(canRecordInspections(role), false, role);
  // The operator inspects but does not keep the checklists.
  assert.equal(canManageMaintenance("Operador"), false);
  assert.equal(canManageMaintenance("EncargadoMaterial"), true);
});

test("web inspections: the addresses of the checklists are in Spanish, inside the maintenance section", async () => {
  const { inventoryPaths } = await paths();
  const base = `/organizaciones/${ORG}/mantenciones`;
  const all = inventoryPaths(ORG);
  assert.equal(all.checklists, `${base}/pautas`);
  assert.equal(all.checklistOf(CATEGORY), `${base}/pautas/${CATEGORY}`);
});

test("web inspections: a checklist is taken only when it is what it should be", async () => {
  const { readChecklistOf } = await checklists();
  assert.deepEqual(readChecklistOf({ checklist: CHECKLIST }), CHECKLIST);
  // A category with no checklist answers null, which is an answer.
  assert.equal(readChecklistOf({ checklist: null }), null);
  const broken = [
    { ...CHECKLIST, version: 0 },
    { ...CHECKLIST, version: 1.5 },
    { ...CHECKLIST, version: "3" },
    { ...CHECKLIST, categoryId: 5 },
    { ...CHECKLIST, updatedAt: undefined },
    { ...CHECKLIST, items: [] },
    { ...CHECKLIST, items: "Presión" },
    {
      ...CHECKLIST,
      items: Array.from({ length: 51 }, () => CHECKLIST.items[0]),
    },
    { ...CHECKLIST, items: [{ text: 5, critical: false }] },
    { ...CHECKLIST, items: [{ text: "Presión", critical: "yes" }] },
    { ...CHECKLIST, items: [null] },
  ];
  for (const checklist of broken)
    assert.equal(
      readChecklistOf({ checklist }),
      undefined,
      JSON.stringify(checklist),
    );
  assert.equal(readChecklistOf({}), undefined);
  assert.equal(readChecklistOf("<!doctype html>"), undefined);
});

test("web inspections: the checklist form says what is wrong with each item and with the whole", async () => {
  const { readChecklistForm } = await checklists();
  const item = (text, critical = false) => ({ text, critical });
  assert.deepEqual(
    readChecklistForm([item("  Presión  ", true), item("Arnés")]),
    {
      errors: {},
      body: {
        items: [
          { text: "Presión", critical: true },
          { text: "Arnés", critical: false },
        ],
      },
    },
  );
  assert.deepEqual(readChecklistForm([item("")]).errors, {
    "text-0": "Escriba el ítem.",
  });
  assert.deepEqual(readChecklistForm([item("Bien"), item("   ")]).errors, {
    "text-1": "Escriba el ítem.",
  });
  assert.deepEqual(readChecklistForm([item("​")]).errors, {
    "text-0": "Escriba un ítem que se pueda leer.",
  });
  assert.deepEqual(readChecklistForm([item("a\u0007b")]).errors, {
    "text-0": "Quite los caracteres que no se pueden guardar.",
  });
  assert.deepEqual(readChecklistForm([item("x".repeat(201))]).errors, {
    "text-0": "Use hasta 200 caracteres.",
  });
  assert.deepEqual(readChecklistForm([item("x".repeat(200))]).errors, {});
  // A checklist has from 1 to 50 items.
  assert.deepEqual(readChecklistForm([]).errors, {
    items: "Agregue al menos un ítem.",
  });
  assert.deepEqual(
    readChecklistForm(Array.from({ length: 51 }, () => item("Uno"))).errors,
    { items: "Una pauta tiene hasta 50 ítems." },
  );
  assert.deepEqual(
    readChecklistForm(Array.from({ length: 50 }, () => item("Uno"))).errors,
    {},
  );
});

test("web inspections: what the checklist form sends is what the API reads", async () => {
  const { readChecklistForm } = await checklists();
  const api = load("modules/mantenciones/dominio/inspection.ts", {
    "./order": load("modules/mantenciones/dominio/order.ts", {
      "node:buffer": require("node:buffer"),
      "./dates": load("modules/mantenciones/dominio/dates.ts"),
    }),
  });
  const plain = (value) => JSON.parse(JSON.stringify(value));
  const texts = [
    "Presión",
    "  con espacios  ",
    "x".repeat(200),
    "x".repeat(201),
    "​",
    "a\u0007b",
    "😀",
    "é",
  ];
  for (const text of texts)
    for (const critical of [true, false]) {
      const { errors, body } = readChecklistForm([{ text, critical }]);
      if (Object.keys(errors).length > 0) continue;
      // What the web lets through the API takes, as the web sent it.
      const stored = api.readChecklist(body);
      assert.notEqual(stored, null, JSON.stringify(text));
      assert.deepEqual(plain(stored), body.items);
    }
  for (const count of [1, 2, 49, 50]) {
    const { errors, body } = readChecklistForm(
      Array.from({ length: count }, (_, number) => ({
        text: `Ítem ${number}`,
        critical: number % 2 === 0,
      })),
    );
    assert.deepEqual(errors, {});
    assert.equal(api.readChecklist(body)?.length, count);
  }
});

test("web inspections: inspections are taken only when they are what they should be", async () => {
  const { readInspectionPage, readInspectionOf } = await inspections();
  const passed = {
    ...INSPECTION,
    outcome: "APROBADA",
    correctiveOrderId: null,
    signature: { ...INSPECTION.signature, name: null },
    results: [
      { text: "Arnés", critical: false, answer: "NO_APLICA", note: null },
    ],
  };
  const page = (list, nextCursor = null) => ({
    inspections: list,
    nextCursor,
  });
  assert.deepEqual(
    readInspectionPage(page([INSPECTION, passed], "abc")),
    page([INSPECTION, passed], "abc"),
  );
  assert.deepEqual(readInspectionOf({ inspection: INSPECTION }), INSPECTION);
  const broken = [
    { ...INSPECTION, outcome: "OTRA" },
    { ...INSPECTION, id: 5 },
    { ...INSPECTION, assetCode: null },
    { ...INSPECTION, correctiveOrderId: 5 },
    { ...INSPECTION, results: "no" },
    { ...INSPECTION, results: [{ ...INSPECTION.results[0], answer: "TAL" }] },
    { ...INSPECTION, results: [{ ...INSPECTION.results[0], critical: 1 }] },
    { ...INSPECTION, results: [{ ...INSPECTION.results[0], note: 5 }] },
    { ...INSPECTION, results: [{ ...INSPECTION.results[0], text: null }] },
    { ...INSPECTION, signature: null },
    { ...INSPECTION, signature: { ...INSPECTION.signature, signedAt: 5 } },
    { ...INSPECTION, signature: { ...INSPECTION.signature, role: undefined } },
    { ...INSPECTION, signature: { ...INSPECTION.signature, name: 5 } },
    // A failed inspection has its order, and a passed one has none.
    { ...INSPECTION, correctiveOrderId: null },
    { ...passed, correctiveOrderId: ORDER_ID },
  ];
  for (const inspection of broken) {
    assert.equal(
      readInspectionPage(page([inspection])),
      undefined,
      JSON.stringify(inspection),
    );
    assert.equal(readInspectionOf({ inspection }), undefined);
  }
  for (const nextCursor of [undefined, "", 5])
    assert.equal(
      readInspectionPage({ inspections: [INSPECTION], nextCursor }),
      undefined,
    );
  assert.equal(readInspectionPage("<!doctype html>"), undefined);
  assert.equal(readInspectionOf({}), undefined);
});

test("web inspections: how it ended, what was found and who signed are said in Spanish", async () => {
  const { outcomeText, answerText, signatureText } = await inspections();
  assert.equal(outcomeText("APROBADA"), "Aprobada");
  assert.equal(outcomeText("REPROBADA"), "Reprobada");
  assert.equal(answerText("CUMPLE"), "Cumple");
  assert.equal(answerText("NO_CUMPLE"), "No cumple");
  assert.equal(answerText("NO_APLICA"), "No aplica");
  assert.equal(
    signatureText(INSPECTION.signature),
    "Firmada por Ana Pérez (Operador)",
  );
  // A person unlinked from the account, or erased, leaves the role.
  assert.equal(
    signatureText({ ...INSPECTION.signature, name: null }),
    "Firmada por una cuenta con el rol Operador",
  );
  assert.equal(
    signatureText({
      ...INSPECTION.signature,
      name: null,
      role: "EncargadoMaterial",
    }),
    "Firmada por una cuenta con el rol Encargado de material",
  );
});

test("web inspections: what is said of a recorded inspection depends on how it ended", async () => {
  const { inspectionSaid } = await inspections();
  assert.equal(
    inspectionSaid(INSPECTION),
    "Se registró la inspección: reprobada. Se abrió una orden correctiva y el activo queda en mantención.",
  );
  const passed = {
    ...INSPECTION,
    outcome: "APROBADA",
    correctiveOrderId: null,
    results: [INSPECTION.results[1]],
  };
  assert.equal(inspectionSaid(passed), "Se registró la inspección: aprobada.");
  // A failure that is not critical is kept in the results and opens nothing.
  assert.equal(
    inspectionSaid({
      ...passed,
      results: [
        { ...INSPECTION.results[1], answer: "NO_CUMPLE", note: "Roto" },
      ],
    }),
    "Se registró la inspección: aprobada. Hay ítems que no cumplen, pero ninguno es crítico: no se abrió ninguna orden.",
  );
});

test("web inspections: an inspection says what was found item by item", async () => {
  const { readInspectionForm } = await inspections();
  const read = (fields, checklist = CHECKLIST) =>
    readInspectionForm(typed(fields), checklist, ASSET);
  assert.deepEqual(
    read({
      "answer-0": "NO_CUMPLE",
      "note-0": " Marca 150 bar ",
      "answer-1": "CUMPLE",
    }),
    {
      errors: {},
      body: {
        assetId: ASSET,
        version: 3,
        results: [
          { answer: "NO_CUMPLE", note: "Marca 150 bar" },
          { answer: "CUMPLE" },
        ],
      },
    },
  );
  // A note is kept when it was written for an item that passed.
  assert.deepEqual(
    read({
      "answer-0": "NO_APLICA",
      "note-0": "No lleva",
      "answer-1": "CUMPLE",
    }).body.results,
    [{ answer: "NO_APLICA", note: "No lleva" }, { answer: "CUMPLE" }],
  );
  // Every item is answered; nothing is chosen for the person.
  assert.deepEqual(read({}).errors, {
    "answer-0": "Elija una respuesta.",
    "answer-1": "Elija una respuesta.",
  });
  assert.deepEqual(read({ "answer-0": "OTRA", "answer-1": "CUMPLE" }).errors, {
    "answer-0": "Elija una respuesta.",
  });
  // A failure cannot do without its note.
  assert.deepEqual(
    read({ "answer-0": "CUMPLE", "answer-1": "NO_CUMPLE" }).errors,
    { "note-1": "Escriba por qué no cumple." },
  );
  assert.deepEqual(
    read({ "answer-0": "CUMPLE", "answer-1": "NO_CUMPLE", "note-1": "  " })
      .errors,
    { "note-1": "Escriba por qué no cumple." },
  );
  assert.deepEqual(
    read({ "answer-0": "CUMPLE", "answer-1": "CUMPLE", "note-1": "​" }).errors,
    { "note-1": "Escriba una nota que se pueda leer." },
  );
  assert.deepEqual(
    read({
      "answer-0": "CUMPLE",
      "answer-1": "CUMPLE",
      "note-1": "x".repeat(501),
    }).errors,
    { "note-1": "Use hasta 500 caracteres." },
  );
});

test("web inspections: what the inspection form sends is what the API reads", async () => {
  const { readInspectionForm } = await inspections();
  const api = load("modules/mantenciones/dominio/inspection.ts", {
    "./order": load("modules/mantenciones/dominio/order.ts", {
      "node:buffer": require("node:buffer"),
      "./dates": load("modules/mantenciones/dominio/dates.ts"),
    }),
  });
  const reading = { id: (value) => (typeof value === "string" ? value : null) };
  const plain = (value) => JSON.parse(JSON.stringify(value));
  const answers = ["CUMPLE", "NO_CUMPLE", "NO_APLICA", ""];
  const notes = ["", "Marca 150 bar", "x".repeat(500), "x".repeat(501), "​"];
  for (const first of answers)
    for (const second of answers)
      for (const note of notes) {
        const fields = {
          "answer-0": first,
          "note-0": note,
          "answer-1": second,
          "note-1": note,
        };
        const { errors, body } = readInspectionForm(
          typed(fields),
          CHECKLIST,
          ASSET,
        );
        if (Object.keys(errors).length > 0) continue;
        const stored = api.readInspection(
          { operationId: OPERATION, ...plain(body) },
          reading,
        );
        // What the web lets through the API takes, as the web sent it.
        assert.notEqual(stored, null, JSON.stringify(fields));
        assert.equal(stored.version, 3);
        assert.deepEqual(plain(stored.answers.map(({ answer }) => answer)), [
          first,
          second,
        ]);
      }
});

test("web inspections: a checklist is read for a category, and a category without one answers none", async (t) => {
  const asked = server(t, (route) =>
    route.endsWith(`/checklists/${CATEGORY}`)
      ? json(200, { checklist: CHECKLIST })
      : json(200, { checklist: null }),
  );
  const client = await showingAna();
  const { checklistQuery } = await store();
  const { ApiError } = await http();
  assert.deepEqual(
    await client.fetchQuery(checklistQuery(ORG, CATEGORY)),
    CHECKLIST,
  );
  const other = "99999999-9999-4999-8999-999999999999";
  assert.equal(await client.fetchQuery(checklistQuery(ORG, other)), null);
  assert.deepEqual(
    asked.map(({ route }) => route),
    [`GET ${ROUTE}/checklists/${CATEGORY}`, `GET ${ROUTE}/checklists/${other}`],
  );
  // The identifier comes from the address bar: what is not one asks nothing.
  await assert.rejects(
    client.fetchQuery(checklistQuery(ORG, "../due")),
    (error) => error instanceof ApiError && error.status === 404,
  );
  assert.equal(asked.length, 2);
});

test("web inspections: a checklist is replaced as a whole, with the account it was typed on", async (t) => {
  const asked = server(t, () => json(200, { checklist: CHECKLIST }));
  const client = await showingAna();
  const { saveChecklist } = await store();
  const { NotSent } = await session();
  const body = { items: CHECKLIST.items };
  assert.deepEqual(
    await saveChecklist(client, ORG, {
      account: "a-1",
      id: CATEGORY,
      body,
    }),
    CHECKLIST,
  );
  assert.deepEqual(
    asked.map(({ route, init }) => [route, init.body]),
    [[`PUT ${ROUTE}/checklists/${CATEGORY}`, JSON.stringify(body)]],
  );
  assert.equal(asked[0].init.headers["content-type"], "application/json");
  await assert.rejects(
    saveChecklist(client, ORG, {
      account: "other",
      id: CATEGORY,
      body,
    }),
    (error) => error instanceof NotSent,
  );
  assert.equal(asked.length, 1);
});

test("web inspections: the inspections of an asset are read a page at a time", async (t) => {
  const asked = server(t, (route) =>
    route.includes("cursor=")
      ? json(200, { inspections: [INSPECTION], nextCursor: null })
      : json(200, { inspections: [INSPECTION], nextCursor: "next" }),
  );
  const client = await showingAna();
  const { inspectionsQuery } = await store();
  const query = inspectionsQuery(ORG, ASSET);
  const read = await client.fetchInfiniteQuery({ ...query, pages: 2 });
  assert.equal(read.pages.length, 2);
  assert.deepEqual(
    asked.map(({ route }) => route),
    [
      `GET ${ROUTE}/inspections?assetId=${ASSET}`,
      `GET ${ROUTE}/inspections?assetId=${ASSET}&cursor=next`,
    ],
  );
  // Of another asset, they are other pages.
  assert.notDeepEqual(query.queryKey, inspectionsQuery(ORG, CATEGORY).queryKey);
});

test("web inspections: an inspection is recorded with the account it was typed on, and what is shown is read again", async (t) => {
  let answer = json(201, { inspection: INSPECTION });
  const asked = server(t, (route) =>
    route.endsWith("/due")
      ? json(200, { due: [] })
      : route.includes("/inspections?")
        ? json(200, { inspections: [], nextCursor: null })
        : answer,
  );
  const client = await showingAna();
  const { recordInspection, inspectionsQuery, dueQuery } = await store();
  const { ApiError } = await http();
  const { NotSent } = await session();
  const body = {
    operationId: OPERATION,
    assetId: ASSET,
    version: 3,
    results: [{ answer: "CUMPLE" }, { answer: "CUMPLE" }],
  };
  const stale = () =>
    [inspectionsQuery(ORG, ASSET), dueQuery(ORG)].map(
      ({ queryKey }) => client.getQueryState(queryKey)?.isInvalidated,
    );
  const read = async () => {
    await client.fetchInfiniteQuery(inspectionsQuery(ORG, ASSET));
    await client.fetchQuery(dueQuery(ORG));
  };
  await read();
  assert.deepEqual(stale(), [false, false]);
  assert.deepEqual(
    await recordInspection(client, ORG, { account: "a-1", body }),
    INSPECTION,
  );
  const sent = asked.find(({ route }) => route.startsWith("POST"));
  assert.equal(sent.route, `POST ${ROUTE}/inspections`);
  assert.equal(sent.init.body, JSON.stringify(body));
  assert.equal(sent.init.headers["content-type"], "application/json");
  // The asset and its orders may have changed with it.
  assert.deepEqual(stale(), [true, true]);
  // A refusal says nothing of what the server holds now: it is read again too.
  await read();
  answer = json(409, { message: "The checklist changed since it was read" });
  await assert.rejects(
    recordInspection(client, ORG, { account: "a-1", body }),
    (error) => error instanceof ApiError && error.status === 409,
  );
  assert.deepEqual(stale(), [true, true]);
  // On another account, nothing is sent.
  const before = asked.length;
  await assert.rejects(
    recordInspection(client, ORG, { account: "other", body }),
    (error) => error instanceof NotSent,
  );
  assert.equal(asked.length, before);
  // An answer that is not an inspection is not taken for one.
  answer = json(201, { inspection: { ...INSPECTION, outcome: "OTRA" } });
  await assert.rejects(
    recordInspection(client, ORG, { account: "a-1", body }),
    (error) => error instanceof ApiError && error.status === 200,
  );
});

test("web inspections: a refused checklist or inspection says why, and a doubtful one says it may have been made", async () => {
  const { checklistProblem, inspectionProblem } = await messages();
  const { ApiError } = await http();
  const refusal = (status, reason) =>
    inspectionProblem(new ApiError(status, reason)).message;
  assert.match(refusal(400), /no aceptó los datos/);
  assert.match(refusal(403), /no tiene permiso/);
  assert.match(refusal(404), /activo ya no existe/);
  assert.match(
    refusal(409, "A decommissioned asset has no maintenance"),
    /dado de baja/,
  );
  assert.match(
    refusal(409, "The category of the asset has no checklist"),
    /ya no tiene pauta/,
  );
  assert.match(
    refusal(409, "The checklist changed since it was read"),
    /pauta cambió/,
  );
  assert.match(
    refusal(409, "The operation identifier belongs to another inspection"),
    /Actualice la página/,
  );
  assert.match(refusal(409, "Something else"), /Actualice la página/);
  for (const status of [200, null, 502, 504])
    assert.match(
      refusal(status),
      /No se pudo confirmar que se registró la inspección/,
    );
  assert.match(refusal(500), /No se pudo/);
  // Every message is for a person: none carries what the API said.
  for (const status of [400, 403, 404, 409, 500])
    assert.doesNotMatch(refusal(status, "The checklist changed"), /since/);
  const saving = (status) => checklistProblem(new ApiError(status)).message;
  assert.match(saving(400), /no aceptó los datos/);
  assert.match(saving(403), /no tiene permiso/);
  assert.match(saving(404), /categoría ya no existe/);
  for (const status of [200, null, 502, 504])
    assert.match(saving(status), /No se pudo confirmar que se guardó/);
  assert.match(saving(500), /No se pudo guardar/);
});

test("web inspections: the reasons the web recognizes are the API's", async () => {
  const { INSPECTION_REASONS } = await messages();
  const { REFUSALS } = load("modules/mantenciones/aplicacion/refusals.ts", {
    "../../../common/organization-scope": {},
    "../dominio/order": {},
    "../dominio/inspection": {},
  });
  assert.deepEqual(INSPECTION_REASONS, {
    decommissioned: REFUSALS.ASSET_DECOMMISSIONED.message,
    noChecklist: REFUSALS.NO_CHECKLIST.message,
    changed: REFUSALS.CHECKLIST_CHANGED.message,
  });
});
