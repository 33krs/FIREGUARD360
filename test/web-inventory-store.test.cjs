const test = require("node:test");
const assert = require("node:assert/strict");
const { createRequire } = require("node:module");

const { AbortController, Response } = globalThis;

// The web's own copy, as its code gets it.
const { QueryClient, QueryObserver } = createRequire(
  require.resolve("../apps/web/package.json"),
)("@tanstack/react-query");

const http = () => import("../apps/web/src/api/http.ts");
const session = () => import("../apps/web/src/session/session-store.ts");
const store = () => import("../apps/web/src/inventory/inventory-store.ts");

const ORG = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const ID = "33333333-3333-4333-8333-333333333333";
const ROUTE = `/api/v1/organizations/${ORG}`;
const ASSET = {
  id: ID,
  code: "BX-04",
  name: "Pitón",
  categoryId: ID,
  placeId: ID,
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
const ANA = {
  account: { id: "a-1", email: "ana@example.test" },
  organizations: [{ id: ORG, name: "Primera", role: "Administrador" }],
};

const answer = (status, body) =>
  new Response(body === undefined ? null : JSON.stringify(body), { status });

/** Answer every request with what `reply` gives, and return what was asked. */
function server(t, reply) {
  const asked = [];
  t.mock.method(globalThis, "fetch", async (path, init = {}) => {
    asked.push({ route: `${init.method ?? "GET"} ${path}`, init });
    const replied = await reply(path, init);
    if (replied instanceof Error) throw replied;
    return replied;
  });
  return asked;
}

const routes = (asked) => asked.map(({ route }) => route);

const refusedWith = (status, reason) => (error) => {
  assert.equal(error.name, "ApiError");
  assert.equal(error.status, status);
  assert.equal(error.reason, reason);
  return true;
};

/** A client whose session is being watched, as the screens watch it. */
async function watching(t) {
  const { sessionQuery } = await session();
  const client = new QueryClient();
  server(t, () => answer(200, ANA));
  const stop = new QueryObserver(client, sessionQuery).subscribe(() => {});
  await client.fetchQuery(sessionQuery);
  t.after(() => {
    stop();
    client.clear();
  });
  return client;
}

const read = (client, query) => client.fetchQuery({ ...query, retry: false });

test("web: each inventory read carries its organization", async (t) => {
  const {
    inventoryKey,
    assetsQuery,
    assetQuery,
    categoriesQuery,
    placesQuery,
  } = await store();
  assert.deepEqual(inventoryKey(ORG), ["inventory", ORG]);
  assert.notDeepEqual(inventoryKey(ORG), inventoryKey(OTHER));
  const category = { id: ID, group: "EppEra", name: "Casco" };
  const place = { id: ID, parentId: null, name: "Bodega" };
  const replies = {
    [`${ROUTE}/assets`]: { assets: [ASSET] },
    [`${ROUTE}/assets/${ID}`]: { asset: ASSET },
    [`${ROUTE}/categories`]: { categories: [category] },
    [`${ROUTE}/places`]: { places: [place] },
  };
  const asked = server(t, (path) => answer(200, replies[path]));
  const client = new QueryClient();
  for (const [query, key, data] of [
    [assetsQuery(ORG), ["assets"], [ASSET]],
    [assetQuery(ORG, ID.toUpperCase()), ["assets", ID], ASSET],
    [categoriesQuery(ORG), ["categories"], [category]],
    [placesQuery(ORG), ["places"], [place]],
  ]) {
    assert.deepEqual(query.queryKey, ["inventory", ORG, ...key]);
    assert.deepEqual(await read(client, query), data);
  }
  assert.deepEqual(routes(asked), [
    `GET ${ROUTE}/assets`,
    `GET ${ROUTE}/assets/${ID}`,
    `GET ${ROUTE}/categories`,
    `GET ${ROUTE}/places`,
  ]);
});

test("web: an answer that is not the expected one is a failure", async (t) => {
  const { assetsQuery, categoriesQuery, placesQuery, assetQuery } =
    await store();
  server(
    t,
    () => new Response("<!doctype html>", { status: 200, headers: {} }),
  );
  for (const query of [
    assetsQuery(ORG),
    assetQuery(ORG, ID),
    categoriesQuery(ORG),
    placesQuery(ORG),
  ])
    await assert.rejects(read(new QueryClient(), query), refusedWith(200));
});

test("web: an address that names no asset asks nothing of the server", async (t) => {
  const { assetQuery } = await store();
  const asked = server(t, () => answer(200));
  for (const id of ["no-existe", "..", "../../../session", `${ID}/../x`, ""])
    await assert.rejects(
      read(new QueryClient(), assetQuery(ORG, id)),
      refusedWith(404),
      id,
    );
  assert.deepEqual(asked, []);
});

test("web: a read that is no longer wanted is given up", async (t) => {
  const { assetsQuery } = await store();
  let arrive;
  const late = new Promise((resolve) => (arrive = resolve));
  const asked = server(t, () => late);
  const client = new QueryClient();
  const reading = read(client, assetsQuery(ORG)).catch(() => {});
  assert.equal(asked[0].init.signal.aborted, false);
  // As signing out or another account does.
  client.removeQueries();
  assert.equal(asked[0].init.signal.aborted, true);
  arrive(answer(200, { assets: [ASSET] }));
  await reading;
  assert.equal(client.getQueryData(assetsQuery(ORG).queryKey), undefined);
});

test("web: a request gives up when its caller or the time limit says", async (t) => {
  const { request } = await http();
  const asked = server(t, () => answer(204));
  const caller = new AbortController();
  await request("/api/v1/x", { signal: caller.signal });
  assert.equal(asked[0].init.signal.aborted, false);
  caller.abort();
  assert.equal(asked[0].init.signal.aborted, true);
  t.mock.method(globalThis.AbortSignal, "timeout", () =>
    globalThis.AbortSignal.abort(),
  );
  await request("/api/v1/x", { signal: new AbortController().signal });
  assert.equal(asked[1].init.signal.aborted, true);
});

// Phones within the build's targets that came before `AbortSignal.any`.
test("web: reads work in a browser without AbortSignal.any", async (t) => {
  const { assetsQuery } = await store();
  const { any } = globalThis.AbortSignal;
  globalThis.AbortSignal.any = undefined;
  t.after(() => (globalThis.AbortSignal.any = any));
  server(t, () => answer(200, { assets: [ASSET] }));
  assert.deepEqual(await read(new QueryClient(), assetsQuery(ORG)), [ASSET]);
});

test("web: a refusal or nothing found asks about the session again", async (t) => {
  const { assetsQuery, saveRecord } = await store();
  const { SESSION_KEY } = await session();
  const client = await watching(t);
  for (const status of [403, 404]) {
    for (const attempt of [
      () => read(client, assetsQuery(ORG)),
      () =>
        saveRecord(client, ORG, {
          collection: "places",
          body: { name: "Patio" },
        }),
    ]) {
      const asked = server(t, (path) =>
        path === "/api/v1/session" ? answer(200, ANA) : answer(status),
      );
      await assert.rejects(attempt(), refusedWith(status));
      assert.equal(asked.length, 2, `${status}`);
      assert.equal(asked[1].route, "GET /api/v1/session");
      assert.equal(client.getQueryData(SESSION_KEY).status, "signed-in");
    }
  }
  // A server or connection problem never signs anyone out, nor asks.
  for (const [reply, status] of [
    [answer(400), 400],
    [answer(409), 409],
    [answer(500), 500],
    [answer(503), 503],
    [new TypeError("offline"), null],
  ]) {
    const asked = server(t, () => reply);
    await assert.rejects(
      saveRecord(client, ORG, { collection: "places", body: {} }),
      refusedWith(status),
    );
    assert.equal(asked.length, 1, `${status}`);
  }
});

test("web: a session ended during the inventory leaves nothing of it", async (t) => {
  const { assetsQuery, categoriesQuery } = await store();
  const { SESSION_KEY } = await session();
  const client = await watching(t);
  client.setQueryData(categoriesQuery(ORG).queryKey, ["kept for Ana"]);
  server(t, () => answer(403));
  await read(client, assetsQuery(ORG)).catch(() => {});
  assert.deepEqual(client.getQueryData(SESSION_KEY), {
    status: "signed-out",
    ended: true,
  });
  assert.equal(client.getQueryData(categoriesQuery(ORG).queryKey), undefined);
  assert.equal(client.getQueryData(assetsQuery(ORG).queryKey), undefined);
});

test("web: a change is sent to its record, and its refusal kept", async (t) => {
  const { saveRecord } = await store();
  const client = new QueryClient();
  const asked = server(t, () => answer(201, { asset: ASSET }));
  const body = { code: "BX-04" };
  assert.deepEqual(
    await saveRecord(client, ORG, { collection: "assets", body }),
    { asset: ASSET },
  );
  await saveRecord(client, ORG, { collection: "categories", id: ID, body });
  assert.deepEqual(routes(asked), [
    `POST ${ROUTE}/assets`,
    `PATCH ${ROUTE}/categories/${ID}`,
  ]);
  for (const { init } of asked) {
    assert.equal(init.headers["content-type"], "application/json");
    assert.deepEqual(JSON.parse(init.body), body);
  }
  const TAKEN = "A place with that name already exists there";
  server(t, () => answer(409, { statusCode: 409, message: TAKEN }));
  await assert.rejects(
    saveRecord(client, ORG, { collection: "places", body }),
    refusedWith(409, TAKEN),
  );
});

test("web: a success without its record is not reported as saved", async (t) => {
  const { saveRecord } = await store();
  const { saveProblem } = await import("../apps/web/src/inventory/messages.ts");
  // Every change is answered with its record; a proxy's page is not one.
  for (const reply of [
    () => new Response("<!doctype html>", { status: 200 }),
    () => new Response(null, { status: 204 }),
    () => answer(201, "ok"),
  ]) {
    server(t, reply);
    const error = await saveRecord(new QueryClient(), ORG, {
      collection: "assets",
      body: {},
    }).then(
      () => assert.fail("reported as saved"),
      (caught) => caught,
    );
    assert.match(
      saveProblem(error, "assets").message,
      /^No se pudo confirmar que se guardó\./,
    );
  }
});
