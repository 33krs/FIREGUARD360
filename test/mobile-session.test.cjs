// The app's side of signing in (T2): where the server is, what is sent to it,
// what becomes of the token kept on the phone, and how a failure is worded.
const test = require("node:test");
const assert = require("node:assert/strict");
const address = () => import("../apps/mobile/src/api/server-address.ts");
const client = () => import("../apps/mobile/src/api/client.ts");
const session = () => import("../apps/mobile/src/session/session.ts");
const messages = () => import("../apps/mobile/src/session/messages.ts");

const BASE = "https://fireguard.example.test";
const ANSWER = {
  account: { id: "account-1", email: "ana@example.test" },
  organizations: [{ id: "org-1", name: "Primera", role: "BODEGUERO" }],
};

const json = (status, body) =>
  new globalThis.Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

/** A client whose requests are kept, answered in order. */
async function clientAnswering(...answers) {
  const { createClient } = await client();
  const sent = [];
  const api = createClient(BASE, {
    fetcher: async (url, init) => {
      sent.push({ url, init });
      const next = answers.shift();
      if (next instanceof Error) throw next;
      return next;
    },
  });
  return { api, sent };
}

/** A phone's secure storage, and what was done to it. */
function storeHolding(token) {
  const store = {
    token,
    async read() {
      return store.token;
    },
    async save(value) {
      store.token = value;
    },
    async clear() {
      store.token = null;
    },
  };
  return store;
}

test("the server is the configured one, or in development the one serving the app", async () => {
  const { serverAddress } = await address();
  const dev = { development: true, devServer: "192.168.1.20:8081" };
  const built = { development: false, devServer: undefined };
  for (const where of [dev, built]) {
    assert.equal(
      serverAddress({ ...where, configured: "https://fireguard.cl/" }),
      "https://fireguard.cl",
    );
    assert.equal(
      serverAddress({ ...where, configured: "https://10.0.0.2:8443" }),
      "https://10.0.0.2:8443",
    );
  }
  // Without TLS the password travels in the clear: only while developing.
  const plain = "http://192.168.1.5:3000";
  assert.equal(serverAddress({ ...dev, configured: plain }), plain);
  assert.equal(serverAddress({ ...built, configured: plain }), null);
  // A wrong setting is not replaced by a guess.
  for (const configured of [
    "fireguard.cl",
    "ftp://fireguard.cl",
    "https://fireguard.cl/api",
    "https://user:secret@fireguard.cl",
    "https://fireguard.cl?x=1",
    "https://",
  ])
    assert.equal(serverAddress({ ...dev, configured }), null, configured);

  assert.equal(serverAddress(dev), "http://192.168.1.20:3000");
  assert.equal(serverAddress({ ...dev, devServer: undefined }), null);
  assert.equal(serverAddress({ ...dev, development: false }), null);
});

test("signing in asks for a token and sends no cookie", async () => {
  const { api, sent } = await clientAnswering(json(200, { token: "app.t" }));
  assert.equal(await api.signIn("ana@example.test", "a password"), "app.t");
  const [{ url, init }] = sent;
  assert.equal(url, `${BASE}/api/v1/login/token`);
  assert.equal(init.method, "POST");
  assert.equal(init.credentials, "omit");
  assert.equal(init.headers["content-type"], "application/json");
  assert.deepEqual(JSON.parse(init.body), {
    email: "ana@example.test",
    password: "a password",
  });
});

test("an answer that is not what it should be is an error with its status", async () => {
  const { ApiError } = await client();
  for (const [answer, status] of [
    [json(401, {}), 401],
    [json(429, {}), 429],
    [json(200, { token: 5 }), 200],
    [new globalThis.Response("<html>", { status: 200 }), 200],
    [new Error("offline"), null],
  ]) {
    const { api } = await clientAnswering(answer);
    await assert.rejects(api.signIn("a@example.test", "p"), (error) => {
      assert.ok(error instanceof ApiError);
      assert.equal(error.status, status);
      return true;
    });
  }
});

test("no request waits forever", async () => {
  const { createClient, ApiError } = await client();
  const api = createClient(BASE, {
    limitMs: 5,
    fetcher: (url, { signal }) =>
      new Promise((resolve, reject) =>
        signal.addEventListener("abort", () => reject(signal.reason)),
      ),
  });
  await assert.rejects(
    api.readSession("app.t"),
    (error) => error instanceof ApiError && error.status === null,
  );
});

test("the session is read with the token, and 403 means it is over", async () => {
  const { api, sent } = await clientAnswering(
    json(200, ANSWER),
    json(403, {}),
    json(200, { account: {}, organizations: [] }),
    json(503, {}),
  );
  assert.deepEqual(await api.readSession("app.t"), ANSWER);
  assert.equal(sent[0].url, `${BASE}/api/v1/session`);
  assert.equal(sent[0].init.headers.authorization, "Bearer app.t");
  assert.equal(sent[0].init.credentials, "omit");
  assert.equal(await api.readSession("app.t"), null);
  await assert.rejects(api.readSession("app.t"), { status: 200 });
  await assert.rejects(api.readSession("app.t"), { status: 503 });
});

test("signing out ends the token's session, and one already over is fine", async () => {
  const { api, sent } = await clientAnswering(
    json(200, {}),
    json(403, {}),
    json(500, {}),
  );
  await api.signOut("app.t");
  assert.equal(sent[0].url, `${BASE}/api/v1/logout`);
  assert.equal(sent[0].init.method, "POST");
  assert.equal(sent[0].init.headers.authorization, "Bearer app.t");
  await api.signOut("app.t");
  await assert.rejects(api.signOut("app.t"), { status: 500 });
});

test("opening the app goes on with the kept token", async () => {
  const { restoreSession } = await session();
  const signedIn = { status: "signed-in", ...ANSWER };

  const empty = await clientAnswering();
  assert.deepEqual(await restoreSession(empty.api, storeHolding(null)), {
    status: "signed-out",
    ended: false,
  });
  assert.equal(empty.sent.length, 0);

  const good = await clientAnswering(json(200, ANSWER));
  assert.deepEqual(
    await restoreSession(good.api, storeHolding("app.t")),
    signedIn,
  );

  // A token the server no longer takes is forgotten.
  const over = await clientAnswering(json(403, {}));
  const old = storeHolding("app.t");
  assert.deepEqual(await restoreSession(over.api, old), {
    status: "signed-out",
    ended: true,
  });
  assert.equal(old.token, null);

  // One that could not be asked about is kept, to ask again.
  for (const answer of [new Error("offline"), json(503, {})]) {
    const down = await clientAnswering(answer);
    const kept = storeHolding("app.t");
    assert.deepEqual(await restoreSession(down.api, kept), {
      status: "unreachable",
    });
    assert.equal(kept.token, "app.t");
  }

  // Storage that cannot be read holds no session.
  const broken = {
    read: () => Promise.reject(new Error("locked")),
    save: async () => {},
    clear: async () => {},
  };
  assert.deepEqual(await restoreSession(empty.api, broken), {
    status: "signed-out",
    ended: false,
  });
});

test("signing in keeps the token, and a refusal keeps nothing", async () => {
  const { startSession } = await session();
  const good = await clientAnswering(
    json(200, { token: "app.new" }),
    json(200, ANSWER),
  );
  const store = storeHolding(null);
  assert.deepEqual(
    await startSession(good.api, store, "ana@example.test", "a password"),
    { status: "signed-in", ...ANSWER },
  );
  assert.equal(store.token, "app.new");
  assert.equal(good.sent[1].init.headers.authorization, "Bearer app.new");

  const refused = await clientAnswering(json(401, {}));
  const untouched = storeHolding(null);
  await assert.rejects(
    startSession(refused.api, untouched, "ana@example.test", "wrong"),
    { status: 401 },
  );
  assert.equal(untouched.token, null);
});

test("signing out forgets the token even when the server cannot be told", async () => {
  const { endSession } = await session();
  for (const answer of [json(200, {}), new Error("offline")]) {
    const { api, sent } = await clientAnswering(answer);
    const store = storeHolding("app.t");
    assert.deepEqual(await endSession(api, store), {
      status: "signed-out",
      ended: false,
    });
    assert.equal(store.token, null);
    assert.equal(sent.length, 1);
  }
});

test("a failed sign-in is worded for who is signing in", async () => {
  const { signInProblem } = await messages();
  const { ApiError } = await client();
  assert.equal(
    signInProblem(new ApiError(401)),
    "El correo o la contraseña no son correctos.",
  );
  assert.equal(
    signInProblem(new ApiError(429)),
    "Demasiados intentos. Espere unos minutos e inténtelo de nuevo.",
  );
  assert.equal(
    signInProblem(new ApiError(null)),
    "No se pudo conectar con el servidor. Revise su conexión e inténtelo de nuevo.",
  );
  for (const error of [new ApiError(500), new Error("storage")])
    assert.equal(
      signInProblem(error),
      "El servidor tuvo un problema. Inténtelo de nuevo en unos minutos.",
    );
});
