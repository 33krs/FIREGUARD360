// The web's side of the label sheets (S1, S3, S5, S6): what is asked, what is
// taken for a document and what a person is told.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { createRequire } = require("node:module");
const { load, plain } = require("../scripts/fixtures/inventory-load.cjs");

const { Response } = globalThis;

// The web's own copy, as its code gets it.
const { QueryClient } = createRequire(
  require.resolve("../apps/web/package.json"),
)("@tanstack/react-query");

const labels = () => import("../apps/web/src/inventory/assets/labels.ts");
const store = () => import("../apps/web/src/inventory/inventory-store.ts");
const messages = () => import("../apps/web/src/inventory/messages.ts");
const http = () => import("../apps/web/src/api/http.ts");
const session = () => import("../apps/web/src/session/session.ts");

const ORG = "11111111-1111-4111-8111-111111111111";
const ID = "33333333-3333-4333-8333-333333333333";
const ROUTE = `/api/v1/organizations/${ORG}/labels`;
const ANA = {
  account: { id: "a-1", email: "ana@example.test" },
  organizations: [{ id: ORG, name: "Primera", role: "Administrador" }],
};

const json = (status, body) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
const pdf = () =>
  new Response("%PDF-the sheet", {
    status: 200,
    headers: { "content-type": "application/pdf" },
  });

/** Signed in as Ana; every other request gets what `reply` gives. */
function server(t, reply) {
  const asked = [];
  t.mock.method(globalThis, "fetch", async (route, init = {}) => {
    if (route === "/api/v1/session") return json(200, ANA);
    asked.push({ route: `${init.method ?? "GET"} ${route}`, init });
    return reply();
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

const make = async (client, change) =>
  (await store()).makeLabels(client, ORG, {
    account: "a-1",
    size: 3,
    selection: { assetIds: [ID] },
    ...change,
  });

test("web labels: the sizes and the limit are the API's", async () => {
  const web = await labels();
  const api = load("modules/reportes/dominio/label-sheet.ts");
  assert.deepEqual(plain(web.LABEL_SIZES), plain(api.LABEL_SIZES));
  assert.equal(web.MAX_LABELS, api.MAX_LABELS);
  assert.ok(web.LABEL_SIZES.includes(web.DEFAULT_LABEL_SIZE));
});

test("web labels: what is chosen is what the list shows, without the retired", async () => {
  const { chosenOf, hasLabel } = await labels();
  const rows = [
    { id: "a", state: "OPERATIVO" },
    { id: "b", state: "DE_BAJA" },
    { id: "c", state: "EN_MANTENCION" },
  ];
  assert.deepEqual(rows.map(hasLabel), [true, false, true]);
  assert.deepEqual(
    chosenOf(rows, new Set(["c", "b", "a", "gone"])).map(({ id }) => id),
    ["a", "c"],
  );
  assert.deepEqual(chosenOf(rows, new Set()), []);
});

test("web labels: a sheet is asked with a size and one way of choosing, and answered as a file", async (t) => {
  const asked = server(t, pdf);
  const client = await showingAna();
  for (const selection of [
    { assetIds: [ID] },
    { placeId: ID },
    { containerId: ID },
  ]) {
    const file = await make(client, { size: 5, selection });
    assert.equal(await file.text(), "%PDF-the sheet");
    const { route, init } = asked.at(-1);
    assert.equal(route, `POST ${ROUTE}`);
    assert.equal(init.headers["content-type"], "application/json");
    assert.deepEqual(JSON.parse(init.body), { size: 5, ...selection });
  }
  assert.equal(asked.length, 3);
});

test("web labels: nothing is asked once the session changed", async (t) => {
  const asked = server(t, pdf);
  const { NotSent } = await session();
  const client = await showingAna();
  await assert.rejects(make(client, { account: "someone-else" }), NotSent);
  assert.deepEqual(asked, []);
});

test("web labels: a refusal keeps its reason, and what is no PDF is no document", async (t) => {
  const replies = [
    json(409, { message: "There are no assets to label" }),
    new Response("<html>proxy</html>", {
      status: 200,
      headers: { "content-type": "text/html" },
    }),
  ];
  server(t, () => replies.shift());
  const { ApiError } = await http();
  const client = await showingAna();
  const failure = (status, reason) => (error) =>
    error instanceof ApiError &&
    error.status === status &&
    error.reason === reason;
  await assert.rejects(
    make(client),
    failure(409, "There are no assets to label"),
  );
  await assert.rejects(make(client), failure(200, undefined));
});

test("web labels: a refusal says what it is about", async () => {
  const { labelProblem } = await messages();
  const { ApiError } = await http();
  const { NotSent } = await session();
  const chosen = { assetIds: [ID] };
  const said = (status, reason, selection = chosen) =>
    labelProblem(new ApiError(status, reason), selection);
  const not = /^No se generaron las etiquetas/;
  for (const status of [null, 200, 400, 403, 404, 409, 413, 500, 502, 503])
    assert.match(said(status), not, String(status));
  assert.match(said(403), /permiso/);
  assert.match(said(404), /activos elegidos ya no existe/);
  assert.match(said(404, undefined, { placeId: ID }), /el lugar ya no existe/);
  assert.match(
    said(404, undefined, { containerId: ID }),
    /el carro ya no existe/,
  );
  assert.match(labelProblem(new NotSent(), chosen), /la sesión cambió/);
});

/** Every reason the API gives for refusing a sheet, as its source writes it. */
function reasons() {
  const source = (file) =>
    fs.readFileSync(
      path.join(__dirname, "../apps/api/src/modules", file),
      "utf8",
    );
  const written = [
    source("reportes/http/label-controller.ts"),
    source("inventario/aplicacion/label-assets.ts"),
  ].join("\n");
  return [
    ...written.matchAll(
      /(?:ConflictException|ServiceUnavailableException|AssetDecommissioned)\(\s*"([^"]+)"/g,
    ),
  ].map(([, reason]) => reason);
}

test("web labels: each reason the API sends has words of its own", async () => {
  const { labelProblem } = await messages();
  const { ApiError } = await http();
  const all = reasons();
  assert.equal(all.length, 4, all.join(" | "));
  const chosen = { assetIds: [ID] };
  for (const reason of all) {
    const status = reason.includes("try again") ? 503 : 409;
    assert.notEqual(
      labelProblem(new ApiError(status, reason), chosen),
      labelProblem(new ApiError(status), chosen),
      reason,
    );
  }
});

test("web labels: more than a document holds is said before asking", async () => {
  const { tooManyLabels } = await messages();
  assert.equal(tooManyLabels(1), undefined);
  assert.equal(tooManyLabels(500), undefined);
  assert.equal(
    tooManyLabels(501),
    "Una plancha admite hasta 500 etiquetas: quite 1 de la selección.",
  );
  assert.match(tooManyLabels(620), /quite 120 de la selección/);
});

test("web labels: only a 403 or a 404 asks the session again", async (t) => {
  let status;
  server(t, () => json(status, {}));
  const { SESSION_KEY } =
    await import("../apps/web/src/session/session-store.ts");
  for (const [code, again] of [
    [403, true],
    [404, true],
    [409, false],
    [503, false],
  ]) {
    status = code;
    const client = await showingAna();
    await assert.rejects(make(client));
    const { isInvalidated } = client.getQueryState(SESSION_KEY);
    assert.equal(isInvalidated, again, String(code));
  }
});
