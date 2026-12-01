const test = require("node:test");
const assert = require("node:assert/strict");
const { createRequire } = require("node:module");
const { setImmediate } = require("node:timers");

const { AbortSignal, DOMException, Response } = globalThis;

// The web's own copy, as its code gets it.
const { MutationObserver, QueryClient } = createRequire(
  require.resolve("../apps/web/package.json"),
)("@tanstack/react-query");

const http = () => import("../apps/web/src/api/http.ts");
const answers = () => import("../apps/web/src/session/session.ts");
const store = () => import("../apps/web/src/session/session-store.ts");

const ANA = {
  account: { id: "a-1", email: "ana@example.test" },
  organizations: [{ id: "o-1", name: "Primera", role: "Administrador" }],
};
const BEA = {
  account: { id: "a-2", email: "bea@example.test" },
  organizations: [],
};
const signedIn = (body) => ({ status: "signed-in", ...body });
const signedOut = (ended) => ({ status: "signed-out", ended });

const answer = (status, body) =>
  new Response(body === undefined ? null : JSON.stringify(body), { status });

/**
 * Answer each request with the next entry, an error meaning no answer, and
 * return what was asked.
 */
function server(t, ...replies) {
  const asked = [];
  t.mock.method(globalThis, "fetch", async (path, init = {}) => {
    asked.push({ route: `${init.method ?? "GET"} ${path}`, init });
    const reply = replies.shift();
    assert.ok(reply, `unexpected request ${path}`);
    if (reply instanceof Error) throw reply;
    return reply;
  });
  return asked;
}

/** A client holding Ana's session and something else read for her. */
async function clientOfAna() {
  const { SESSION_KEY } = await store();
  const client = new QueryClient();
  client.setQueryData(SESSION_KEY, signedIn(ANA));
  client.setQueryData(["assets", "o-1"], ["Ana's"]);
  return client;
}

const held = async (client) => {
  const { SESSION_KEY } = await store();
  return {
    session: client.getQueryData(SESSION_KEY),
    assets: client.getQueryData(["assets", "o-1"]),
  };
};

const refusedWith = (status) => (error) => {
  assert.equal(error.name, "ApiError");
  assert.equal(error.status, status);
  return true;
};

test("web: each answer of the session route means one thing", async () => {
  const { sessionFromAnswer } = await answers();
  assert.deepEqual(sessionFromAnswer(200, ANA), signedIn(ANA));
  assert.deepEqual(sessionFromAnswer(200, BEA), signedIn(BEA));
  assert.deepEqual(
    sessionFromAnswer(403, { statusCode: 403 }),
    signedOut(false),
  );
  for (const status of [401, 404, 429, 500, 502])
    assert.throws(() => sessionFromAnswer(status, ANA), refusedWith(status));
  const organization = ANA.organizations[0];
  for (const body of [
    undefined,
    null,
    "<!doctype html>",
    {},
    { account: ANA.account },
    { organizations: [] },
    { ...ANA, account: { id: "a-1" } },
    { ...ANA, organizations: {} },
    { ...ANA, organizations: [null] },
    { ...ANA, organizations: [{ ...organization, name: undefined }] },
    { ...ANA, organizations: [{ ...organization, role: 1 }] },
  ])
    assert.throws(() => sessionFromAnswer(200, body), refusedWith(200));
});

test("web: a session that stops being there was ended by the server", async () => {
  const { followSession } = await answers();
  const gone = signedOut(false);
  assert.deepEqual(followSession(undefined, gone), signedOut(false));
  assert.deepEqual(followSession(signedIn(ANA), gone), signedOut(true));
  // Asking again does not take the explanation away.
  assert.deepEqual(followSession(signedOut(true), gone), signedOut(true));
  assert.deepEqual(followSession(signedOut(false), gone), signedOut(false));
  assert.deepEqual(
    followSession(signedOut(true), signedIn(BEA)),
    signedIn(BEA),
  );
});

test("web: every request has a time limit and no answer says so", async (t) => {
  const { request } = await http();
  const asked = server(t, answer(204));
  await request("/api/v1/session");
  assert.ok(asked[0].init.signal instanceof AbortSignal);

  t.mock.method(AbortSignal, "timeout", () =>
    AbortSignal.abort(new DOMException("late", "TimeoutError")),
  );
  t.mock.method(globalThis, "fetch", async (_path, { signal }) => {
    signal.throwIfAborted();
    return answer(200);
  });
  await assert.rejects(request("/api/v1/session"), refusedWith(null));
});

test("web: the session query reads the session route", async (t) => {
  const { sessionQuery } = await store();
  const client = new QueryClient();
  const ask = () => client.fetchQuery({ ...sessionQuery, retry: false });
  const asked = server(
    t,
    answer(200, ANA),
    new TypeError("fetch failed"),
    new Response("<!doctype html>", { status: 200 }),
    answer(500),
  );
  assert.deepEqual(await ask(), signedIn(ANA));
  assert.equal(asked[0].route, "GET /api/v1/session");
  for (const status of [null, 200, 500])
    await assert.rejects(ask(), refusedWith(status));
});

test("web: what was cached for an account goes with its session", async (t) => {
  const { sessionQuery } = await store();
  for (const [reply, session, assets] of [
    [answer(200, ANA), signedIn(ANA), ["Ana's"]],
    [answer(200, BEA), signedIn(BEA), undefined],
    [answer(403), signedOut(true), undefined],
  ]) {
    const client = await clientOfAna();
    server(t, reply);
    await client.fetchQuery(sessionQuery);
    assert.deepEqual(await held(client), { session, assets });
  }
});

test("web: signing in leaves nothing cached from before", async (t) => {
  const { signIn } = await store();
  const credentials = { email: "bea@example.test", password: "secret words" };
  const client = await clientOfAna();
  const asked = server(t, answer(200, { authenticated: true }));
  await signIn(client, credentials);
  assert.equal(asked[0].route, "POST /api/v1/login");
  assert.equal(asked[0].init.headers["content-type"], "application/json");
  assert.deepEqual(JSON.parse(asked[0].init.body), credentials);
  assert.deepEqual(await held(client), {
    session: undefined,
    assets: undefined,
  });

  for (const status of [400, 401, 403, 429, 500, null]) {
    const untouched = await clientOfAna();
    server(t, status === null ? new TypeError("offline") : answer(status));
    await assert.rejects(
      signIn(untouched, credentials),
      refusedWith(status),
      `${status}`,
    );
    assert.deepEqual(await held(untouched), {
      session: signedIn(ANA),
      assets: ["Ana's"],
    });
  }
});

test("web: signing out is only done when the server has no session", async (t) => {
  const { signOut } = await store();
  const done = { session: signedOut(false), assets: undefined };
  const kept = { session: signedIn(ANA), assets: ["Ana's"] };

  let client = await clientOfAna();
  let asked = server(t, answer(200, { authenticated: false }));
  await signOut(client);
  assert.deepEqual(
    asked.map(({ route }) => route),
    ["POST /api/v1/logout"],
  );
  assert.deepEqual(await held(client), done);

  // 403 is the answer both to a session already gone and to a refusal.
  client = await clientOfAna();
  asked = server(t, answer(403), answer(403));
  await signOut(client);
  assert.equal(asked[1].route, "GET /api/v1/session");
  assert.deepEqual(await held(client), done);

  for (const [replies, status] of [
    [[answer(403), answer(200, ANA)], 403],
    [[answer(403), answer(500)], 500],
    [[answer(500)], 500],
    [[new TypeError("offline")], null],
  ]) {
    client = await clientOfAna();
    server(t, ...replies);
    await assert.rejects(signOut(client), refusedWith(status));
    assert.deepEqual(await held(client), kept);
  }
});

test("web: an answer still on its way cannot undo signing out", async (t) => {
  const { sessionQuery, signOut } = await store();
  const client = await clientOfAna();
  let arrive;
  const late = new Promise((resolve) => (arrive = resolve));
  t.mock.method(globalThis, "fetch", async (path) =>
    path === "/api/v1/session" ? late : answer(200),
  );
  const asking = client.fetchQuery(sessionQuery).catch(() => {});
  await signOut(client);
  arrive(answer(200, ANA));
  await asking;
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(await held(client), {
    session: signedOut(false),
    assets: undefined,
  });
});

test("web: a request gives up after 20 seconds", async (t) => {
  const { request } = await http();
  const limit = t.mock.method(AbortSignal, "timeout");
  server(t, answer(204));
  await request("/api/v1/session");
  assert.deepEqual(limit.mock.calls[0].arguments, [20_000]);
});

/** What the mutation cache holds, as text. */
const mutated = (client) =>
  JSON.stringify(
    client
      .getMutationCache()
      .getAll()
      .map((mutation) => mutation.state.variables),
  );

test("web: the credentials are in no cache after signing in", async (t) => {
  const { signIn } = await store();
  const client = new QueryClient();
  server(t, answer(401), answer(200, { authenticated: true }));
  let entered = 0;
  const login = new MutationObserver(client, {
    mutationFn: (credentials) => signIn(client, credentials),
    onSuccess: () => entered++,
  });
  const attempt = (password) =>
    login.mutate({ email: "bea@example.test", password }).catch(() => {});
  await attempt("wrong words");
  await attempt("secret words");
  assert.equal(entered, 1);
  assert.equal(mutated(client), "[]");
});

test("web: no change made in a session outlives it", async (t) => {
  const { sessionQuery, signOut } = await store();
  const changed = async () => {
    const client = await clientOfAna();
    await new MutationObserver(client, { mutationFn: async () => {} }).mutate({
      name: "Ana's",
    });
    assert.notEqual(mutated(client), "[]");
    return client;
  };
  let client = await changed();
  server(t, answer(200, { authenticated: false }));
  await signOut(client);
  assert.equal(mutated(client), "[]");

  // The server ends it, or it is another account's now.
  for (const reply of [answer(403), answer(200, BEA)]) {
    client = await changed();
    server(t, reply);
    await client.fetchQuery(sessionQuery);
    assert.equal(mutated(client), "[]");
  }
});

const wayBack = () => import("../apps/web/src/session/way-back.ts");
const CODE = "/q/abcdefghij_KLMNOPQ-012";

test("web: only a scanned address is a way back after signing in", async () => {
  const { wayBackFrom, readWayBack } = await wayBack();
  assert.deepEqual(wayBackFrom(CODE, null), { back: CODE, account: null });
  assert.deepEqual(wayBackFrom(CODE, "a-1"), { back: CODE, account: "a-1" });
  assert.deepEqual(readWayBack({ back: CODE, account: null }), {
    back: CODE,
    account: null,
  });
  // Every other screen is left as signing in has always left it.
  for (const path of [
    "/",
    "/organizaciones",
    "/organizaciones/o-1/activos/a-1",
    "/ingresar",
  ])
    assert.equal(wayBackFrom(path, "a-1"), undefined, path);
  for (const back of [
    "https://evil.example/q/abc",
    "//evil.example/q/abc",
    "/\\evil.example",
    "\\\\evil.example",
    "/q/\\evil.example",
    "/q/..",
    "/q/../organizaciones",
    "/q/a/b",
    "/q/%2F%2Fevil.example",
    "/q/abc?next=//evil.example",
    "/q/abc#//evil.example",
    "/q/abc\n",
    "/q/",
    "q/abc",
    " /q/abc",
    "javascript:alert(1)",
    "/organizaciones",
    // A pattern alone would read this one as its only text.
    ["/q/abc"],
    7,
    null,
    undefined,
  ])
    assert.equal(readWayBack({ back, account: null }), undefined, `${back}`);
  for (const state of [
    null,
    undefined,
    "/q/abc",
    {},
    { back: CODE },
    { back: CODE, account: 7 },
    { notice: "Activo guardado." },
  ])
    assert.equal(readWayBack(state), undefined, JSON.stringify(state));
});

test("web: the way back of one account is not another's", async () => {
  const { isAnothersWayBack } = await wayBack();
  assert.equal(isAnothersWayBack({ back: CODE, account: "a-1" }, "a-2"), true);
  assert.equal(isAnothersWayBack({ back: CODE, account: "a-1" }, "a-1"), false);
  // Opened without a session, it is for whoever signs in to see it.
  assert.equal(isAnothersWayBack({ back: CODE, account: null }, "a-2"), false);
  assert.equal(isAnothersWayBack(null, "a-2"), false);
});
