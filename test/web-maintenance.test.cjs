// The web's side of maintenance plans and the due list (S7.1, S7.3, S8): who is
// offered them, how what the API answers is read, what the form sends, and what
// a person is told when a save is refused.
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
const plans = () => import("../apps/web/src/maintenance/plan.ts");
const due = () => import("../apps/web/src/maintenance/due.ts");
const store = () => import("../apps/web/src/maintenance/maintenance-store.ts");
const messages = () => import("../apps/web/src/maintenance/messages.ts");
const http = () => import("../apps/web/src/api/http.ts");
const session = () => import("../apps/web/src/session/session.ts");

const ORG = "11111111-1111-4111-8111-111111111111";
const CATEGORY = "22222222-2222-4222-8222-222222222222";
const ASSET = "33333333-3333-4333-8333-333333333333";
const PLAN_ID = "44444444-4444-4444-8444-444444444444";
const ROUTE = `/api/v1/organizations/${ORG}/maintenance`;
const ANA = {
  account: { id: "a-1", email: "ana@example.test" },
  organizations: [{ id: ORG, name: "Primera", role: "EncargadoMaterial" }],
};

const json = (status, body) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

const PLAN = {
  id: PLAN_ID,
  name: "Prueba hidrostática",
  categoryId: CATEGORY,
  assetId: null,
  intervalMonths: 60,
  intervalDays: null,
  firstDate: "2027-01-31",
  active: true,
  createdAt: "2026-12-06T10:00:00.000Z",
};

const DUE = {
  planId: PLAN_ID,
  planName: "Prueba hidrostática",
  assetId: ASSET,
  assetCode: "ERA-01",
  assetName: "Equipo respirador",
  dueOn: "2026-12-01",
  lastDoneOn: null,
  overdue: true,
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

test("web maintenance: the roles that manage the inventory are offered maintenance, the rest are not", async () => {
  const { canManageMaintenance } = await organizations();
  const roles = [
    "Administrador",
    "EncargadoMaterial",
    "Operador",
    "Consulta",
    "Nuevo",
    "administrador",
    "toString",
  ];
  assert.deepEqual(roles.map(canManageMaintenance), [
    true,
    true,
    false,
    false,
    false,
    false,
    false,
  ]);
});

test("web maintenance: the addresses are in Spanish, inside the organization", async () => {
  const { inventoryPaths } = await paths();
  const base = `/organizaciones/${ORG}`;
  const all = inventoryPaths(ORG);
  assert.equal(all.maintenance, `${base}/mantenciones`);
  assert.equal(all.plans, `${base}/mantenciones/planes`);
  assert.equal(all.newPlan, `${base}/mantenciones/planes/nuevo`);
  assert.equal(
    all.newPlanFor(ASSET),
    `${base}/mantenciones/planes/nuevo?activo=${ASSET}`,
  );
  assert.equal(
    all.editPlan(PLAN_ID),
    `${base}/mantenciones/planes/${PLAN_ID}/editar`,
  );
  assert.equal(all.orders, `${base}/mantenciones/ordenes`);
});

test("web maintenance: plans and the due list are taken only when they are what they should be", async () => {
  const { readPlan, readPlans } = await plans();
  const { readDue } = await due();
  assert.deepEqual(readPlans({ plans: [PLAN] }), [PLAN]);
  assert.deepEqual(readPlans({ plans: [] }), []);
  assert.deepEqual(readPlan({ plan: PLAN }), PLAN);
  const broken = [
    { ...PLAN, name: 5 },
    { ...PLAN, active: "yes" },
    { ...PLAN, intervalMonths: "60" },
    { ...PLAN, assetId: undefined },
    { ...PLAN, firstDate: null },
  ];
  for (const plan of broken) {
    assert.equal(readPlans({ plans: [plan] }), undefined, JSON.stringify(plan));
    assert.equal(readPlan({ plan }), undefined);
  }
  // Neither covers anything, or both intervals at once: it cannot be a plan.
  assert.equal(
    readPlans({ plans: [{ ...PLAN, categoryId: null }] }),
    undefined,
  );
  assert.equal(
    readPlans({ plans: [{ ...PLAN, intervalDays: 30 }] }),
    undefined,
  );
  for (const body of [undefined, null, "plans", {}, { plans: {} }])
    assert.equal(readPlans(body), undefined);

  assert.deepEqual(readDue({ due: [DUE] }), [DUE]);
  assert.deepEqual(readDue({ due: [{ ...DUE, lastDoneOn: "2026-06-01" }] }), [
    { ...DUE, lastDoneOn: "2026-06-01" },
  ]);
  for (const item of [
    { ...DUE, overdue: "yes" },
    { ...DUE, dueOn: 20261201 },
    { ...DUE, assetCode: null },
  ])
    assert.equal(readDue({ due: [item] }), undefined, JSON.stringify(item));
});

test("web maintenance: how often a plan repeats, and when something is due, are said in Spanish", async () => {
  const { intervalText } = await plans();
  const { dueText, lastDoneText } = await due();
  assert.equal(intervalText(PLAN), "Cada 60 meses");
  assert.equal(intervalText({ ...PLAN, intervalMonths: 1 }), "Cada 1 mes");
  assert.equal(
    intervalText({ ...PLAN, intervalMonths: null, intervalDays: 30 }),
    "Cada 30 días",
  );
  assert.equal(
    intervalText({ ...PLAN, intervalMonths: null, intervalDays: 1 }),
    "Cada 1 día",
  );
  assert.equal(dueText(DUE), "Vencida desde el 01-12-2026");
  assert.equal(
    dueText({ ...DUE, overdue: false, dueOn: "2027-01-31" }),
    "Vence el 31-01-2027",
  );
  assert.equal(lastDoneText(DUE), "Nunca se hizo");
  assert.equal(
    lastDoneText({ ...DUE, lastDoneOn: "2026-06-01" }),
    "Última vez: 01-06-2026",
  );
});

test("web maintenance: a new plan sends what it covers, how often and since when", async () => {
  const { readPlanForm } = await plans();
  const read = (fields, incomplete = [], before, assetId) =>
    readPlanForm(typed(fields), new Set(incomplete), before, assetId);
  const FIELDS = {
    name: " Prueba hidrostática ",
    categoryId: CATEGORY,
    every: "60",
    unit: "months",
    firstDate: "2027-01-31",
  };
  assert.deepEqual(read(FIELDS), {
    errors: {},
    body: {
      name: "Prueba hidrostática",
      categoryId: CATEGORY,
      intervalMonths: 60,
      firstDate: "2027-01-31",
    },
  });
  // Days send the other interval, and only it.
  assert.deepEqual(read({ ...FIELDS, every: "30", unit: "days" }).body, {
    name: "Prueba hidrostática",
    categoryId: CATEGORY,
    intervalDays: 30,
    firstDate: "2027-01-31",
  });
  // A plan of one asset sends it and never a category, even one left typed.
  assert.deepEqual(read(FIELDS, [], undefined, ASSET).body, {
    name: "Prueba hidrostática",
    assetId: ASSET,
    intervalMonths: 60,
    firstDate: "2027-01-31",
  });
  // A day in the past is how the history starts.
  assert.deepEqual(read({ ...FIELDS, firstDate: "2020-02-29" }).errors, {});
  // Whether it is active is not asked of a new plan.
  assert.equal("active" in read({ ...FIELDS, active: "yes" }).body, false);
});

test("web maintenance: a plan form says what is wrong with each field", async () => {
  const { readPlanForm } = await plans();
  const read = (fields, incomplete = [], assetId) =>
    readPlanForm(typed(fields), new Set(incomplete), undefined, assetId).errors;
  assert.deepEqual(read({}), {
    name: "Escriba el nombre.",
    categoryId: "Elija una categoría.",
    every: "Escriba un número entero de 1 a 1200.",
    firstDate: "Escriba la fecha en que vence por primera vez.",
  });
  // Nothing to choose when it is for one asset.
  assert.equal("categoryId" in read({}, [], ASSET), false);
  const GOOD = {
    name: "Aceite",
    categoryId: CATEGORY,
    every: "6",
    unit: "months",
    firstDate: "2027-01-31",
  };
  assert.deepEqual(read({ ...GOOD, name: "x".repeat(101) }), {
    name: "Use hasta 100 caracteres.",
  });
  // The most that is accepted depends on the unit, as in the API.
  for (const [unit, max] of [
    ["months", 1200],
    ["days", 36500],
  ]) {
    const message = `Escriba un número entero de 1 a ${max}.`;
    assert.deepEqual(read({ ...GOOD, unit, every: String(max) }), {});
    for (const every of ["0", String(max + 1), "-1", "1.5", "1e2", "dos", " "])
      assert.deepEqual(
        read({ ...GOOD, unit, every }),
        { every: message },
        `${unit} ${every}`,
      );
  }
  assert.deepEqual(read({ ...GOOD, unit: "years" }), {
    unit: "Elija si se repite en meses o en días.",
  });
  // A day typed only in part reaches the form as empty.
  assert.deepEqual(read({ ...GOOD, firstDate: "" }, ["firstDate"]), {
    firstDate: "Escriba una fecha completa.",
  });
  for (const firstDate of ["2026-02-30", "31-01-2027", "275760-01-01"])
    assert.deepEqual(
      read({ ...GOOD, firstDate }),
      { firstDate: "Escriba una fecha completa." },
      firstDate,
    );
});

test("web maintenance: editing a plan sends only what changed, and never what it covers", async () => {
  const { readPlanForm } = await plans();
  const SAME = {
    name: PLAN.name,
    every: "60",
    unit: "months",
    firstDate: PLAN.firstDate,
    active: "yes",
    // What the form never offers to change, left typed.
    categoryId: "otra",
  };
  const read = (fields, before = PLAN) =>
    readPlanForm(typed({ ...SAME, ...fields }), new Set(), before);
  assert.deepEqual(read({}), { errors: {}, body: {} });
  assert.deepEqual(read({ name: "Hidrostática 5 años" }).body, {
    name: "Hidrostática 5 años",
  });
  assert.deepEqual(read({ every: "36" }).body, { intervalMonths: 36 });
  // Another unit sends the other interval, which the API takes in place of
  // the first.
  assert.deepEqual(read({ every: "90", unit: "days" }).body, {
    intervalDays: 90,
  });
  assert.deepEqual(read({ firstDate: "2027-03-01" }).body, {
    firstDate: "2027-03-01",
  });
  // A box left unchecked is not sent by the browser: that archives the plan.
  assert.deepEqual(read({ active: "" }).body, { active: false });
  assert.deepEqual(read({ active: "" }, { ...PLAN, active: false }).body, {});
  assert.deepEqual(read({ active: "yes" }, { ...PLAN, active: false }).body, {
    active: true,
  });
  const days = { ...PLAN, intervalMonths: null, intervalDays: 30 };
  assert.deepEqual(read({ every: "30", unit: "days" }, days).body, {});
  assert.deepEqual(read({ every: "1", unit: "months" }, days).body, {
    intervalMonths: 1,
  });
});

test("web maintenance: what the plan form sends is what the API reads", async () => {
  const { readPlanForm } = await plans();
  const dates = load("modules/mantenciones/dominio/dates.ts");
  const api = load("modules/mantenciones/dominio/plan.ts", {
    "../../../common/display-name": load("common/display-name.ts"),
    "./dates": dates,
  });
  const reading = { id: (value) => (typeof value === "string" ? value : null) };
  const plain = (value) => JSON.parse(JSON.stringify(value));
  // A name is checked for its length only, as every name of the web is: a
  // control character is refused by the API with a 400, which the form says.
  const names = ["Aceite", " Aceite ", "x".repeat(100), "x".repeat(101)];
  const days = [
    "2027-01-31",
    "2020-02-29",
    "2026-02-30",
    "0999-01-01",
    "9999-12-31",
  ];
  const everies = ["1", "1200", "1201", "36500", "36501", "0", "12.5"];
  for (const name of names)
    for (const firstDate of days)
      for (const unit of ["months", "days"])
        for (const every of everies) {
          const fields = { name, categoryId: CATEGORY, every, unit, firstDate };
          const { errors, body } = readPlanForm(typed(fields), new Set());
          const stored = api.readNewPlan(body, reading);
          // What the web lets through the API takes, as the web sent it.
          if (Object.keys(errors).length === 0) {
            assert.notEqual(stored, null, JSON.stringify(fields));
            assert.equal(stored.name, body.name);
            assert.equal(stored.firstDate, body.firstDate);
          }
        }
  // And what the API takes of an edit, of what the web sends.
  const changes = api.readPlanChanges(
    plain(
      readPlanForm(
        typed({
          name: "Nuevo",
          every: "3",
          unit: "days",
          firstDate: PLAN.firstDate,
        }),
        new Set(),
        PLAN,
      ).body,
    ),
  );
  assert.deepEqual(plain(changes), {
    name: "Nuevo",
    intervalDays: 3,
    intervalMonths: null,
    active: false,
  });
});

test("web maintenance: plans and the due list are read from the maintenance routes", async (t) => {
  const asked = server(t, (route) =>
    route === `${ROUTE}/plans`
      ? json(200, { plans: [PLAN] })
      : route === `${ROUTE}/plans/${PLAN_ID}`
        ? json(200, { plan: PLAN })
        : route === `${ROUTE}/due`
          ? json(200, { due: [DUE] })
          : json(404, {}),
  );
  const client = await showingAna();
  const { plansQuery, planQuery, dueQuery } = await store();
  assert.deepEqual(await client.fetchQuery(plansQuery(ORG)), [PLAN]);
  assert.deepEqual(await client.fetchQuery(planQuery(ORG, PLAN_ID)), PLAN);
  assert.deepEqual(await client.fetchQuery(dueQuery(ORG)), [DUE]);
  assert.deepEqual(
    asked.map(({ route }) => route),
    [`GET ${ROUTE}/plans`, `GET ${ROUTE}/plans/${PLAN_ID}`, `GET ${ROUTE}/due`],
  );
  // The identifier comes from the address bar: what is not one asks nothing.
  const { ApiError } = await http();
  await assert.rejects(
    client.fetchQuery(planQuery(ORG, "../due")),
    (error) => error instanceof ApiError && error.status === 404,
  );
  assert.equal(asked.length, 3);
});

test("web maintenance: an answer that is not what was asked for is not taken for it", async (t) => {
  server(t, () => json(200, { plans: [{ ...PLAN, name: 5 }] }));
  const client = await showingAna();
  const { plansQuery } = await store();
  const { ApiError } = await http();
  await assert.rejects(
    client.fetchQuery({ ...plansQuery(ORG), retry: false }),
    (error) => error instanceof ApiError && error.status === 200,
  );
});

test("web maintenance: a plan is created and changed with the account it was typed on", async (t) => {
  const asked = server(t, (route, init) =>
    init.method === "POST"
      ? json(201, { plan: PLAN })
      : json(200, { plan: { ...PLAN, active: false } }),
  );
  const client = await showingAna();
  const { savePlan } = await store();
  const created = await savePlan(client, ORG, {
    account: "a-1",
    body: { name: PLAN.name },
  });
  assert.deepEqual(created, PLAN);
  const changed = await savePlan(client, ORG, {
    account: "a-1",
    id: PLAN_ID,
    body: { active: false },
  });
  assert.equal(changed.active, false);
  assert.deepEqual(
    asked.map(({ route, init }) => [route, init.body]),
    [
      [`POST ${ROUTE}/plans`, JSON.stringify({ name: PLAN.name })],
      [`PATCH ${ROUTE}/plans/${PLAN_ID}`, JSON.stringify({ active: false })],
    ],
  );
  assert.equal(asked[0].init.headers["content-type"], "application/json");
});

test("web maintenance: a save made on another account sends nothing", async (t) => {
  const asked = server(t, () => json(201, { plan: PLAN }));
  const client = await showingAna();
  const { savePlan } = await store();
  const { NotSent } = await session();
  await assert.rejects(
    savePlan(client, ORG, { account: "other", body: {} }),
    (error) => error instanceof NotSent,
  );
  assert.equal(asked.length, 0);
});

test("web maintenance: a save that was not understood is not taken for made", async (t) => {
  server(t, () => json(201, { plan: { ...PLAN, active: "yes" } }));
  const client = await showingAna();
  const { savePlan } = await store();
  const { ApiError } = await http();
  await assert.rejects(
    savePlan(client, ORG, { account: "a-1", body: {} }),
    (error) => error instanceof ApiError && error.status === 200,
  );
});

test("web maintenance: a refused plan says why, and a doubtful one says it may have been saved", async () => {
  const { planProblem } = await messages();
  const { ApiError } = await http();
  const refusal = (status, reason) => planProblem(new ApiError(status, reason));
  assert.match(refusal(400).message, /no aceptó los datos/);
  assert.match(refusal(403).message, /no tiene permiso/);
  assert.match(planProblem(new ApiError(404)).message, /categoría o el activo/);
  assert.match(
    planProblem(new ApiError(404), true).message,
    /el plan ya no existe/,
  );
  assert.match(
    refusal(409, "A decommissioned asset has no maintenance").message,
    /dado de baja/,
  );
  for (const status of [200, null, 502, 504])
    assert.match(
      planProblem(new ApiError(status)).message,
      /No se pudo confirmar que se guardó/,
    );
  assert.match(refusal(500).message, /No se pudo guardar/);
  // Every message is for a person: none carries what the API said.
  for (const status of [400, 403, 404, 409, 500])
    assert.doesNotMatch(
      refusal(status, "A decommissioned asset").message,
      /asset/,
    );
});

test("web maintenance: the reasons the web recognizes are the API's", async () => {
  const { DECOMMISSIONED_REASON } = await messages();
  const { REFUSALS } = load("modules/mantenciones/aplicacion/refusals.ts", {
    "../../../common/organization-scope": {},
    "../dominio/order": {},
    "../dominio/inspection": {},
  });
  assert.equal(DECOMMISSIONED_REASON, REFUSALS.ASSET_DECOMMISSIONED.message);
});
