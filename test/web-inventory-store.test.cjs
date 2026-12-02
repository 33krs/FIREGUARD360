const test = require("node:test");
const assert = require("node:assert/strict");
const { createRequire } = require("node:module");
const { URLSearchParams } = require("node:url");

const { AbortController, Response, setImmediate } = globalThis;

// The web's own copy, as its code gets it.
const { QueryClient, QueryObserver } = createRequire(
  require.resolve("../apps/web/package.json"),
)("@tanstack/react-query");

const http = () => import("../apps/web/src/api/http.ts");
const session = () => import("../apps/web/src/session/session-store.ts");
const store = () => import("../apps/web/src/inventory/inventory-store.ts");
const assetList = () =>
  import("../apps/web/src/inventory/assets/asset-list.ts");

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
  containerId: null,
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

const BETO = { ...ANA, account: { id: "b-1", email: "beto@example.test" } };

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

const turn = () => new Promise((resolve) => setImmediate(resolve));

const sentToTheInventory = (asked) =>
  routes(asked).filter((route) => route.includes("/api/v1/organizations/"));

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

/** The pages of the list the query asks for, as many as there are. */
const readList = (client, query, pages = 1) =>
  client.fetchInfiniteQuery({ ...query, pages, retry: false });

/** A page of the list, as the API answers it. */
const page = (assets, nextCursor = null) => ({
  assets,
  containers: [],
  nextCursor,
});

/** Answer the session route as Ana, and every other request with `reply`. */
const signedIn = (t, reply) =>
  server(t, (path, init) =>
    path === "/api/v1/session" ? answer(200, ANA) : reply(path, init),
  );

/** A change typed on a screen of Ana's. */
const asAna = (change) => ({ account: "a-1", ...change });

test("web: each inventory read carries its organization", async (t) => {
  const { inventoryKey, assetQuery, categoriesQuery, placesQuery } =
    await store();
  assert.deepEqual(inventoryKey(ORG), ["inventory", ORG]);
  assert.notDeepEqual(inventoryKey(ORG), inventoryKey(OTHER));
  const category = { id: ID, group: "EppEra", name: "Casco" };
  const place = { id: ID, parentId: null, name: "Bodega" };
  const replies = {
    [`${ROUTE}/assets/${ID}`]: { asset: ASSET },
    [`${ROUTE}/categories`]: { categories: [category] },
    [`${ROUTE}/places`]: { places: [place] },
  };
  const asked = server(t, (path) => answer(200, replies[path]));
  const client = new QueryClient();
  for (const [query, key, data] of [
    [assetQuery(ORG, ID.toUpperCase()), ["assets", ID], ASSET],
    [categoriesQuery(ORG), ["categories"], [category]],
    [placesQuery(ORG), ["places"], [place]],
  ]) {
    assert.deepEqual(query.queryKey, ["inventory", ORG, ...key]);
    assert.deepEqual(await read(client, query), data);
  }
  assert.deepEqual(routes(asked), [
    `GET ${ROUTE}/assets/${ID}`,
    `GET ${ROUTE}/categories`,
    `GET ${ROUTE}/places`,
  ]);
});

test("web: the list is read a page at a time, for the filters asked", async (t) => {
  const { inventoryKey, assetListQuery } = await store();
  const { NO_FILTERS } = await assetList();
  const second = { ...ASSET, id: OTHER, code: "BX-05" };
  const asked = server(t, (path) =>
    answer(
      200,
      path.includes("cursor=") ? page([second]) : page([ASSET], "next-1"),
    ),
  );
  const client = new QueryClient();
  const everything = assetListQuery(ORG, NO_FILTERS);
  assert.deepEqual(everything.queryKey, [
    ...inventoryKey(ORG),
    "assets",
    "list",
    NO_FILTERS,
  ]);
  const data = await readList(client, everything, 2);
  assert.deepEqual(data.pages, [page([ASSET], "next-1"), page([second])]);
  // The last page says there is none after it.
  assert.equal(everything.getNextPageParam(data.pages[1]), undefined);
  assert.equal(everything.getNextPageParam(data.pages[0]), "next-1");
  assert.deepEqual(routes(asked), [
    `GET ${ROUTE}/assets`,
    `GET ${ROUTE}/assets?cursor=next-1`,
  ]);

  // Each filter has its own pages, and is asked for by name.
  const filters = { ...NO_FILTERS, search: "pitón", state: "DE_BAJA" };
  const filtered = assetListQuery(ORG, filters);
  assert.notDeepEqual(filtered.queryKey, everything.queryKey);
  await readList(client, filtered);
  const query = new URLSearchParams(routes(asked)[2].split("?")[1]);
  assert.deepEqual(Object.fromEntries(query), {
    q: "pitón",
    state: "DE_BAJA",
  });
  // Another organization never shares them.
  assert.notDeepEqual(
    assetListQuery(OTHER, NO_FILTERS).queryKey.slice(0, 2),
    everything.queryKey.slice(0, 2),
  );
});

test("web: the carts to choose from are what the Material Mayor categories hold, page after page", async (t) => {
  const { inventoryKey, cartsQuery } = await store();
  const MAYOR = "55555555-5555-4555-8555-555555555555";
  const OTHER_MAYOR = "66666666-6666-4666-8666-666666666666";
  const cart = (code, categoryId) => ({ ...ASSET, id: code, code, categoryId });
  const asked = server(t, (path) => {
    const query = new URLSearchParams(path.split("?")[1]);
    if (query.get("categoryId") === OTHER_MAYOR)
      return answer(200, page([cart("C-3", OTHER_MAYOR)]));
    return answer(
      200,
      query.get("cursor")
        ? page([cart("C-2", MAYOR)])
        : page([cart("C-1", MAYOR)], "next-1"),
    );
  });
  const client = new QueryClient();
  const carts = cartsQuery(ORG, [MAYOR, OTHER_MAYOR]);
  assert.deepEqual(carts.queryKey, [
    ...inventoryKey(ORG),
    "assets",
    "carts",
    [MAYOR, OTHER_MAYOR],
  ]);
  const found = await read(client, carts);
  assert.deepEqual(
    found.map(({ code }) => code),
    ["C-1", "C-2", "C-3"],
  );
  // Each category by its own, and the retired ones are left out by the API.
  assert.deepEqual(routes(asked), [
    `GET ${ROUTE}/assets?categoryId=${MAYOR}`,
    `GET ${ROUTE}/assets?categoryId=${MAYOR}&cursor=next-1`,
    `GET ${ROUTE}/assets?categoryId=${OTHER_MAYOR}`,
  ]);
  // Without a category of Material Mayor there is nothing to ask.
  asked.length = 0;
  assert.deepEqual(await read(client, cartsQuery(ORG, [])), []);
  assert.deepEqual(asked, []);
});

test("web: what is inside a cart is read by the cart, a page at a time", async (t) => {
  const { assetListQuery } = await store();
  const { NO_FILTERS } = await assetList();
  const inside = { ...ASSET, placeId: null, containerId: ID };
  const asked = server(t, () => answer(200, page([inside])));
  const client = new QueryClient();
  const contents = assetListQuery(ORG, { ...NO_FILTERS, containerId: ID });
  const data = await readList(client, contents);
  assert.deepEqual(data.pages, [page([inside])]);
  assert.deepEqual(routes(asked), [`GET ${ROUTE}/assets?containerId=${ID}`]);
  // Its pages are not those of the list of everything.
  assert.notDeepEqual(
    contents.queryKey,
    assetListQuery(ORG, NO_FILTERS).queryKey,
  );
});

test("web: an answer that is not the expected one is a failure", async (t) => {
  const { assetListQuery, categoriesQuery, placesQuery, assetQuery } =
    await store();
  const { NO_FILTERS } = await assetList();
  server(
    t,
    () => new Response("<!doctype html>", { status: 200, headers: {} }),
  );
  await assert.rejects(
    readList(new QueryClient(), assetListQuery(ORG, NO_FILTERS)),
    refusedWith(200),
  );
  for (const query of [
    assetQuery(ORG, ID),
    categoriesQuery(ORG),
    placesQuery(ORG),
  ])
    await assert.rejects(read(new QueryClient(), query), refusedWith(200));
  // A list that does not say where it goes on is not one.
  server(t, () => answer(200, { assets: [ASSET] }));
  await assert.rejects(
    readList(new QueryClient(), assetListQuery(ORG, NO_FILTERS)),
    refusedWith(200),
  );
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
  const { assetListQuery } = await store();
  const { NO_FILTERS } = await assetList();
  const everything = assetListQuery(ORG, NO_FILTERS);
  let arrive;
  const late = new Promise((resolve) => (arrive = resolve));
  const asked = server(t, () => late);
  const client = new QueryClient();
  const reading = readList(client, everything).catch(() => {});
  assert.equal(asked[0].init.signal.aborted, false);
  // As signing out or another account does.
  client.removeQueries();
  assert.equal(asked[0].init.signal.aborted, true);
  arrive(answer(200, page([ASSET])));
  await reading;
  assert.equal(client.getQueryData(everything.queryKey), undefined);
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
  const { assetListQuery } = await store();
  const { NO_FILTERS } = await assetList();
  const { any } = globalThis.AbortSignal;
  globalThis.AbortSignal.any = undefined;
  t.after(() => (globalThis.AbortSignal.any = any));
  server(t, () => answer(200, page([ASSET])));
  const { pages } = await readList(
    new QueryClient(),
    assetListQuery(ORG, NO_FILTERS),
  );
  assert.deepEqual(pages, [page([ASSET])]);
});

test("web: a refusal or nothing found asks about the session again", async (t) => {
  const { assetListQuery, saveRecord } = await store();
  const { NO_FILTERS } = await assetList();
  const { SESSION_KEY } = await session();
  const client = await watching(t);
  for (const status of [403, 404]) {
    for (const attempt of [
      () => readList(client, assetListQuery(ORG, NO_FILTERS)),
      () =>
        saveRecord(
          client,
          ORG,
          asAna({ collection: "places", body: { name: "Patio" } }),
        ),
    ]) {
      const asked = signedIn(t, () => answer(status));
      await assert.rejects(attempt(), refusedWith(status));
      assert.equal(routes(asked).at(-1), "GET /api/v1/session", `${status}`);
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
    const asked = signedIn(t, () => reply);
    await assert.rejects(
      saveRecord(client, ORG, asAna({ collection: "places", body: {} })),
      refusedWith(status),
    );
    assert.equal(asked.length, 2, `${status}`);
  }
});

test("web: a session ended during the inventory leaves nothing of it", async (t) => {
  const { assetListQuery, categoriesQuery } = await store();
  const { NO_FILTERS } = await assetList();
  const { SESSION_KEY } = await session();
  const client = await watching(t);
  client.setQueryData(categoriesQuery(ORG).queryKey, ["kept for Ana"]);
  const everything = assetListQuery(ORG, NO_FILTERS);
  server(t, () => answer(403));
  await readList(client, everything).catch(() => {});
  assert.deepEqual(client.getQueryData(SESSION_KEY), {
    status: "signed-out",
    ended: true,
  });
  assert.equal(client.getQueryData(categoriesQuery(ORG).queryKey), undefined);
  assert.equal(client.getQueryData(everything.queryKey), undefined);
});

test("web: a change is sent to its record, and its refusal kept", async (t) => {
  const { saveRecord } = await store();
  const client = await watching(t);
  const asked = signedIn(t, () => answer(201, { asset: ASSET }));
  const body = { code: "BX-04" };
  assert.deepEqual(
    await saveRecord(client, ORG, asAna({ collection: "assets", body })),
    { asset: ASSET },
  );
  await saveRecord(
    client,
    ORG,
    asAna({ collection: "categories", id: ID, body }),
  );
  assert.deepEqual(routes(asked), [
    "GET /api/v1/session",
    `POST ${ROUTE}/assets`,
    "GET /api/v1/session",
    `PATCH ${ROUTE}/categories/${ID}`,
  ]);
  for (const { init } of [asked[1], asked[3]]) {
    assert.equal(init.headers["content-type"], "application/json");
    assert.deepEqual(JSON.parse(init.body), body);
  }
  const TAKEN = "A place with that name already exists there";
  signedIn(t, () => answer(409, { statusCode: 409, message: TAKEN }));
  await assert.rejects(
    saveRecord(client, ORG, asAna({ collection: "places", body })),
    refusedWith(409, TAKEN),
  );
});

test("web: a success without its record is not reported as saved", async (t) => {
  const { saveRecord } = await store();
  const { saveProblem } = await import("../apps/web/src/inventory/messages.ts");
  const client = await watching(t);
  // Every change is answered with its record; a proxy's page is not one.
  for (const reply of [
    () => new Response("<!doctype html>", { status: 200 }),
    () => new Response(null, { status: 204 }),
    () => answer(201, "ok"),
  ]) {
    signedIn(t, reply);
    const error = await saveRecord(
      client,
      ORG,
      asAna({ collection: "assets", body: {} }),
    ).then(
      () => assert.fail("reported as saved"),
      (caught) => caught,
    );
    assert.match(
      saveProblem(error, "assets").message,
      /^No se pudo confirmar que se guardó\./,
    );
  }
});

test("web: nothing is sent unless the screen's account still holds the session", async (t) => {
  const { categoriesQuery, saveRecord } = await store();
  const { SESSION_KEY } = await session();
  const { saveProblem } = await import("../apps/web/src/inventory/messages.ts");
  const change = asAna({ collection: "places", body: { name: "Patio" } });
  const kept = categoriesQuery(ORG).queryKey;
  const OTHERS = /^No se guardó: la sesión cambió\./;
  for (const [reply, said, holds] of [
    [() => answer(200, BETO), OTHERS, "b-1"],
    [() => answer(403), OTHERS, undefined],
    [() => answer(503), /^No se guardó\. El servidor tuvo un problema/, "a-1"],
    [
      () => new TypeError("offline"),
      /^No se guardó\. No se pudo conectar/,
      "a-1",
    ],
  ]) {
    const client = await watching(t);
    client.setQueryData(kept, ["kept for Ana"]);
    const asked = server(t, reply);
    const error = await saveRecord(client, ORG, change).then(
      () => assert.fail("sent"),
      (caught) => caught,
    );
    assert.equal(error.name, "NotSent");
    assert.match(saveProblem(error, "places").message, said);
    assert.deepEqual(sentToTheInventory(asked), []);
    assert.equal(client.getQueryData(SESSION_KEY).account?.id, holds);
    // What was read for Ana goes with Ana, and stays only with Ana.
    assert.equal(client.getQueryData(kept) === undefined, holds !== "a-1");
  }
});

test("web: an answer asked for before a save is not taken for the session now", async (t) => {
  const { saveRecord } = await store();
  const { SESSION_KEY } = await session();
  const client = await watching(t);
  let early;
  const replies = [
    new Promise((resolve) => (early = resolve)),
    answer(200, BETO),
  ];
  const asked = server(t, () => replies.shift() ?? answer(200, BETO));
  const asking = client.refetchQueries({ queryKey: SESSION_KEY });
  const saving = saveRecord(
    client,
    ORG,
    asAna({ collection: "places", body: {} }),
  );
  const refused = assert.rejects(saving, { name: "NotSent" });
  setImmediate(() => early(answer(200, ANA)));
  await Promise.all([refused, asking]);
  assert.deepEqual(sentToTheInventory(asked), []);
});

test("web: a second save does not let the first one through unchecked", async (t) => {
  const { saveRecord } = await store();
  const client = await watching(t);
  let release;
  const gate = new Promise((resolve) => (release = resolve));
  const asked = server(t, async () => {
    await gate;
    return answer(200, BETO);
  });
  const save = () =>
    saveRecord(client, ORG, asAna({ collection: "places", body: {} }));
  const first = assert.rejects(save(), { name: "NotSent" });
  await turn();
  const second = assert.rejects(save(), { name: "NotSent" });
  await turn();
  release();
  await Promise.all([first, second]);
  assert.deepEqual(sentToTheInventory(asked), []);
});

test("web: signing out while a save is being checked sends nothing", async (t) => {
  const { saveRecord } = await store();
  const { SESSION_KEY, signOut } = await session();
  const client = await watching(t);
  // The check is answered before the session closes, and arrives after.
  let release;
  const late = new Promise((resolve) => (release = resolve));
  let closed = false;
  const asked = server(t, (path) => {
    if (path === "/api/v1/logout") {
      closed = true;
      return answer(204);
    }
    return closed ? answer(403) : late.then(() => answer(200, ANA));
  });
  const saving = assert.rejects(
    saveRecord(client, ORG, asAna({ collection: "places", body: {} })),
    { name: "NotSent" },
  );
  await turn();
  await signOut(client);
  release();
  await saving;
  assert.deepEqual(sentToTheInventory(asked), []);
  assert.deepEqual(client.getQueryData(SESSION_KEY), {
    status: "signed-out",
    ended: false,
  });
});

test("web: the session is asked before a save even if the clock stepped back", async (t) => {
  const { saveRecord } = await store();
  const client = await watching(t);
  const earlier = Date.now() - 60_000;
  t.mock.method(Date, "now", () => earlier);
  const asked = server(t, () => answer(200, BETO));
  await assert.rejects(
    saveRecord(client, ORG, asAna({ collection: "places", body: {} })),
    { name: "NotSent" },
  );
  assert.deepEqual(sentToTheInventory(asked), []);
  assert.equal(routes(asked)[0], "GET /api/v1/session");
});

const TOKEN = "abcdefghij_KLMNOPQ-012";
const SCAN = { organizationId: ORG, assetId: ID };

test("web: a scanned code asks where it leads, and nothing of it is kept", async (t) => {
  const { qrQuery } = await store();
  const asked = server(t, () => answer(200, SCAN));
  const query = qrQuery(TOKEN);
  assert.deepEqual(query.queryKey, ["qr", TOKEN]);
  // A code replaced since must not open from memory.
  assert.equal(query.gcTime, 0);
  assert.deepEqual(await read(new QueryClient(), query), SCAN);
  assert.deepEqual(routes(asked), [`GET /api/v1/qr/${TOKEN}`]);
  for (const body of [{}, { organizationId: ORG }, "<!doctype html>"]) {
    server(t, () => answer(200, body));
    await assert.rejects(
      read(new QueryClient(), qrQuery(TOKEN)),
      refusedWith(200),
    );
  }
});

test("web: an address that cannot be a code asks nothing of the server", async (t) => {
  const { qrQuery } = await store();
  const asked = server(t, () => answer(200, SCAN));
  for (const token of [
    "",
    "..",
    "../../session",
    TOKEN.slice(1),
    `${TOKEN}a`,
    `${TOKEN.slice(1)}.`,
    `${TOKEN.slice(1)}%`,
  ])
    await assert.rejects(
      read(new QueryClient(), qrQuery(token)),
      refusedWith(404),
      token,
    );
  assert.deepEqual(asked, []);
});

/** A client of Ana's holding an asset with its code, as its screen does. */
async function holdingCode(t) {
  const { assetQuery } = await store();
  const client = await watching(t);
  const { queryKey } = assetQuery(ORG, ID);
  client.setQueryData(queryKey, { ...ASSET, qrToken: TOKEN });
  return { client, queryKey };
}
const NEW_CODE = { asset: { ...ASSET, qrToken: "n".repeat(22) } };
const askForCode = async (client) => {
  const { regenerateQr } = await store();
  return regenerateQr(client, ORG, { account: "a-1", assetId: ID });
};

test("web: a new code is asked for only in the name of the screen's account", async (t) => {
  let { client, queryKey } = await holdingCode(t);
  let asked = signedIn(t, () => answer(200, NEW_CODE));
  await askForCode(client);
  assert.deepEqual(routes(asked), [
    "GET /api/v1/session",
    `POST ${ROUTE}/assets/${ID}/qr`,
  ]);
  assert.equal(asked[1].init.body, undefined);
  // The code that stopped working is not held; what else was read stays.
  assert.deepEqual(client.getQueryData(queryKey), {
    ...ASSET,
    qrToken: undefined,
  });

  ({ client, queryKey } = await holdingCode(t));
  asked = server(t, () => answer(503));
  await assert.rejects(askForCode(client), { name: "NotSent" });
  assert.deepEqual(sentToTheInventory(asked), []);
  assert.equal(client.getQueryData(queryKey).qrToken, TOKEN);
});

test("web: no new code is asked for once the browser has another account", async (t) => {
  const { client } = await holdingCode(t);
  // Signed in from another window: the session answers, as somebody else.
  const asked = server(t, () => answer(200, BETO));
  await assert.rejects(askForCode(client), { name: "NotSent" });
  assert.deepEqual(sentToTheInventory(asked), []);
});

test("web: a code that may have been replaced is not held", async (t) => {
  // Without an answer, with one that does not show the new code, or with a
  // failure that does not say the change was not made.
  for (const [reply, status] of [
    [() => new TypeError("offline"), null],
    [() => answer(502), 502],
    [() => answer(504), 504],
    [() => new Response("<!doctype html>", { status: 200 }), 200],
    [() => answer(200, { asset: ASSET }), 200],
    [() => answer(408), 408],
    [() => answer(500), 500],
    [() => answer(503), 503],
  ]) {
    const { client, queryKey } = await holdingCode(t);
    signedIn(t, reply);
    await assert.rejects(askForCode(client), refusedWith(status));
    assert.equal(client.getQueryData(queryKey).qrToken, undefined, `${status}`);
  }
  // A refusal leaves the code as it was.
  for (const status of [403, 404, 409, 429]) {
    const { client, queryKey } = await holdingCode(t);
    signedIn(t, () => answer(status));
    await assert.rejects(askForCode(client), refusedWith(status));
    assert.equal(client.getQueryData(queryKey).qrToken, TOKEN, `${status}`);
  }
});

test("web: a read still on its way cannot bring a replaced code back", async (t) => {
  const { assetQuery } = await store();
  const { client, queryKey } = await holdingCode(t);
  let release;
  const late = new Promise((resolve) => (release = resolve));
  signedIn(t, (path) =>
    path.endsWith("/qr")
      ? answer(200, NEW_CODE)
      : late.then(() => answer(200, { asset: { ...ASSET, qrToken: TOKEN } })),
  );
  const stop = new QueryObserver(client, assetQuery(ORG, ID)).subscribe(
    () => {},
  );
  t.after(stop);
  await turn();
  await askForCode(client);
  release();
  await turn();
  await turn();
  assert.equal(client.getQueryData(queryKey).qrToken, undefined);
});

const RETIRED = {
  ...ASSET,
  state: "DE_BAJA",
  decommissionedOn: "2026-01-01",
  decommissionReason: "Retirado",
};
const BAJA = { decommissionedOn: "2026-01-01", decommissionReason: "Retirado" };
const retire = async (client) => {
  const { decommissionAsset } = await store();
  return decommissionAsset(client, ORG, {
    account: "a-1",
    assetId: ID,
    body: BAJA,
  });
};
const remove = async (client) => {
  const { deleteAsset } = await store();
  return deleteAsset(client, ORG, { account: "a-1", assetId: ID });
};

test("web: a baja is sent to its asset, in the name of the screen's account", async (t) => {
  const client = await watching(t);
  const asked = signedIn(t, () => answer(200, { asset: RETIRED }));
  assert.deepEqual(await retire(client), RETIRED);
  assert.deepEqual(routes(asked), [
    "GET /api/v1/session",
    `POST ${ROUTE}/assets/${ID}/decommission`,
  ]);
  assert.equal(asked[1].init.headers["content-type"], "application/json");
  assert.deepEqual(JSON.parse(asked[1].init.body), BAJA);
  // The browser has another account now: nothing is sent.
  const other = server(t, () => answer(200, BETO));
  await assert.rejects(retire(client), { name: "NotSent" });
  assert.deepEqual(sentToTheInventory(other), []);
});

test("web: a deletion is sent to its asset, in the name of the screen's account", async (t) => {
  const client = await watching(t);
  const asked = signedIn(t, () => answer(200, { deleted: true }));
  assert.equal(await remove(client), undefined);
  assert.deepEqual(routes(asked), [
    "GET /api/v1/session",
    `DELETE ${ROUTE}/assets/${ID}`,
  ]);
  assert.equal(asked[1].init.body, undefined);
  const other = server(t, () => answer(200, BETO));
  await assert.rejects(remove(client), { name: "NotSent" });
  assert.deepEqual(sentToTheInventory(other), []);
});

test("web: an answer that does not show the end of an asset is not reported as made", async (t) => {
  const client = await watching(t);
  // A proxy's page, nothing, an asset that was not retired, a deletion not made.
  for (const reply of [
    () => new Response("<!doctype html>", { status: 200 }),
    () => new Response(null, { status: 204 }),
    () => answer(200, { asset: ASSET }),
    () => answer(200, { asset: { ...RETIRED, state: "OPERATIVO" } }),
    () => answer(200, { asset: "x" }),
  ]) {
    signedIn(t, reply);
    await assert.rejects(retire(client), refusedWith(200));
  }
  for (const reply of [
    () => new Response("<!doctype html>", { status: 200 }),
    () => new Response(null, { status: 204 }),
    () => answer(200, {}),
    () => answer(200, { deleted: false }),
    () => answer(200, { deleted: "true" }),
  ]) {
    signedIn(t, reply);
    await assert.rejects(remove(client), refusedWith(200));
  }
});

test("web: a refusal of a baja or a deletion asks about the session again", async (t) => {
  const client = await watching(t);
  for (const status of [403, 404]) {
    for (const attempt of [retire, remove]) {
      const asked = signedIn(t, () => answer(status));
      await assert.rejects(attempt(client), refusedWith(status));
      assert.equal(routes(asked).at(-1), "GET /api/v1/session", `${status}`);
    }
  }
  // Another refusal says what it is, and asks nothing more.
  for (const attempt of [retire, remove]) {
    const asked = signedIn(t, () =>
      answer(409, { statusCode: 409, message: "x" }),
    );
    await assert.rejects(attempt(client), refusedWith(409, "x"));
    assert.equal(asked.length, 2);
  }
});
