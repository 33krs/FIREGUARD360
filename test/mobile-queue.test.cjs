// What is recorded without signal: the queue the phone app keeps and sends.
const assert = require("node:assert/strict");
const { test } = require("node:test");
const {
  client,
  session,
  sheet,
  ORGANIZATION,
  AXE,
  MASK,
  BASE,
  database,
  copies,
  world,
  phone,
} = require("../scripts/fixtures/mobile-phone.cjs");
const { setTimeout } = globalThis;

const INSPECTIONS = `${BASE}/maintenance/inspections`;
const moves = (assetId) => `${BASE}/assets/${assetId}/movements`;
const action = (kind, assetId, operationId, body, rest) => ({
  operationId,
  organizationId: ORGANIZATION,
  assetId,
  kind,
  body: { operationId, ...body },
  ...rest,
});
const assignment = (assetId, operationId) =>
  action("assignment", assetId, operationId, {
    kind: "assignment",
    personId: "ana",
  });
const giveBack = (assetId, operationId, where) =>
  action("return", assetId, operationId, { kind: "return", ...where });
const inspection = (assetId, operationId, answer = "NO_CUMPLE") =>
  action(
    "inspection",
    assetId,
    operationId,
    { assetId, version: 2, results: [{ answer, note: "Roto" }] },
    { items: ["Sin daños"], failed: answer === "NO_CUMPLE" },
  );

/** What the server says when it takes nothing more of an operation. */
const refusal = (status, message, rest) => [status, { message, ...rest }];
const settled = () => new Promise((resolve) => setTimeout(resolve, 20));
const rows = (read) =>
  Object.fromEntries(read.rows.map(({ label, value }) => [label, value]));

/** A phone with its copy taken, and then without signal. */
async function away() {
  const made = await phone();
  const sessions = await made.open();
  await sessions.takeCopy(ORGANIZATION);
  made.state.down = true;
  made.state.time += 60_000;
  const read = async (assetId) => {
    const { loadSheet } = await sheet();
    return loadSheet(sessions.ask, ORGANIZATION, assetId, "Operador");
  };
  return { ...made, sessions, read };
}

const signalBack = (state, later = 0) => {
  state.down = false;
  state.time += later;
};
const posted = (state) => state.posts.map(({ body }) => body.operationId);
const waiting = (sessions) =>
  sessions.pending().map(({ operationId, status }) => [operationId, status]);

test("recorded with signal, it is sent as it is and nothing waits", async () => {
  const { state, open } = await phone();
  const sessions = await open();
  const outcome = await sessions.record(assignment(MASK, "op-a"));
  assert.equal(outcome.status, "sent");
  assert.equal(outcome.value.id, "made-op-a");
  assert.deepEqual(state.posts, [
    {
      path: moves(MASK),
      body: { operationId: "op-a", kind: "assignment", personId: "ana" },
      account: "account-1",
    },
  ]);
  assert.deepEqual(sessions.pending(), []);
});

test("without signal it waits on the phone, and the copy shows it done", async () => {
  const { sessions, read } = await away();
  assert.deepEqual(await sessions.record(assignment(MASK, "op-a")), {
    status: "waiting",
  });
  assert.deepEqual(waiting(sessions), [["op-a", "waiting"]]);
  const held = await read(MASK);
  assert.match(rows(held).Asignación, /^Asignado a Ana Soto/);
  assert.equal(held.actions.assign, false);
  assert.equal(held.actions.giveBack, true);

  await sessions.record(giveBack(AXE, "op-r", { placeId: "shelf" }));
  const back = await read(AXE);
  assert.equal(rows(back).Lugar, "Estante 3");
  assert.equal(back.actions.giveBack, false);
});

test("a failed critical item leaves the asset in maintenance on the copy", async () => {
  const { sessions, read } = await away();
  await sessions.record(inspection(AXE, "op-ok", "CUMPLE"));
  assert.equal(rows(await read(AXE)).Estado, "Operativo");
  await sessions.record(inspection(MASK, "op-bad"));
  const sheetOf = await read(MASK);
  assert.equal(rows(sheetOf).Estado, "En mantención");
  assert.equal(sheetOf.actions.assign, false);
});

test("with signal they are sent in the order done, saying when and what was known", async () => {
  const { state, sessions } = await away();
  await sessions.record(giveBack(AXE, "op-r"));
  state.time += 60_000;
  await sessions.record(assignment(AXE, "op-a"));
  await sessions.record(inspection(MASK, "op-i"));
  signalBack(state, 100_000);
  await sessions.sync();
  assert.deepEqual(
    state.posts.map(({ path, body }) => [path, body]),
    [
      [
        moves(AXE),
        {
          operationId: "op-r",
          kind: "return",
          secondsAgo: 160,
          after: "op-1",
        },
      ],
      [
        moves(AXE),
        {
          operationId: "op-a",
          kind: "assignment",
          personId: "ana",
          secondsAgo: 100,
          after: "op-r",
        },
      ],
      [
        INSPECTIONS,
        {
          operationId: "op-i",
          assetId: MASK,
          version: 2,
          results: [{ answer: "NO_CUMPLE", note: "Roto" }],
          secondsAgo: 100,
          items: ["Sin daños"],
        },
      ],
    ],
  );
  assert.deepEqual(sessions.pending(), []);
});

test("what the server keeps for review is settled and not sent again", async () => {
  const { state, sessions } = await away();
  await sessions.record(assignment(MASK, "op-a"));
  state.reply = () => refusal(409, "The asset has moved since", { kept: true });
  signalBack(state);
  await sessions.sync();
  await sessions.sync();
  assert.deepEqual(posted(state), ["op-a"]);
  const [kept] = sessions.pending();
  assert.equal(kept.status, "review");
  assert.deepEqual(kept.refusal, {
    status: 409,
    reason: "The asset has moved since",
  });
  assert.equal(kept.asset, "M-01 Máscara");
});

test("a 409 not kept is sent once more, then told, and the rest goes on", async () => {
  const { state, sessions } = await away();
  await sessions.record(assignment(MASK, "op-a"));
  await sessions.record(inspection(AXE, "op-b", "CUMPLE"));
  const taken = state.reply;
  state.reply = (path, sent) =>
    sent.operationId === "op-a"
      ? refusal(409, "The asset is already assigned")
      : taken(path, sent);
  signalBack(state);
  await sessions.sync();
  assert.deepEqual(posted(state), ["op-a", "op-a", "op-b"]);
  assert.deepEqual(waiting(sessions), [["op-a", "refused"]]);
  assert.equal(
    sessions.pending()[0].refusal.reason,
    "The asset is already assigned",
  );
});

test("a 409 that records on the second try is not told as refused", async () => {
  const { state, sessions } = await away();
  await sessions.record(assignment(MASK, "op-a"));
  const taken = state.reply;
  state.reply = (path, sent) =>
    state.posts.length === 1
      ? refusal(409, "The asset is already assigned")
      : taken(path, sent);
  signalBack(state);
  await sessions.sync();
  assert.deepEqual(sessions.pending(), []);
});

test("another refusal is told with its status, and not sent again", async () => {
  for (const status of [400, 403, 404]) {
    const { state, sessions } = await away();
    await sessions.record(assignment(MASK, "op-a"));
    state.reply = () => refusal(status, "No");
    signalBack(state);
    await sessions.sync();
    assert.deepEqual(posted(state), ["op-a"]);
    assert.equal(sessions.pending()[0].status, "refused");
    assert.equal(sessions.pending()[0].refusal.status, status);
  }
});

test("with no usable answer, the rest waits", async () => {
  // A page of a network's own door is no answer of the server's either.
  for (const status of [200, 408, 429, 500, 502]) {
    const { state, sessions } = await away();
    await sessions.record(assignment(MASK, "op-a"));
    await sessions.record(inspection(AXE, "op-b"));
    state.reply = () => [status, {}];
    signalBack(state);
    await sessions.sync();
    assert.deepEqual(posted(state), ["op-a"], `${status}`);
    assert.deepEqual(waiting(sessions), [
      ["op-a", "waiting"],
      ["op-b", "waiting"],
    ]);
  }
});

test("on the form with signal, a refusal is said and nothing is kept", async () => {
  const { state, open } = await phone();
  const sessions = await open();
  state.reply = () => refusal(409, "The asset is already assigned");
  await assert.rejects(sessions.record(assignment(MASK, "op-a")), {
    status: 409,
    reason: "The asset is already assigned",
  });
  assert.deepEqual(sessions.pending(), []);
});

test("signing out keeps what waits, and only its account sends it", async () => {
  const { state, sessions } = await away();
  await sessions.record(assignment(MASK, "op-a"));
  await sessions.signOut();
  assert.deepEqual(sessions.pending(), []);

  signalBack(state);
  state.account = "account-2";
  await sessions.signIn("b@example.test", "secret");
  await sessions.sync();
  assert.deepEqual(state.posts, []);
  assert.deepEqual(sessions.pending(), []);

  await sessions.signOut();
  state.account = "account-1";
  await sessions.signIn("a@example.test", "secret");
  await settled();
  assert.deepEqual(posted(state), ["op-a"]);
  assert.deepEqual(sessions.pending(), []);
});

test("opening the app again sends what waited", async () => {
  const { state, open, sessions } = await away();
  await sessions.record(assignment(MASK, "op-a"));
  signalBack(state, 60_000);
  const again = await open();
  await settled();
  assert.equal(state.posts[0].body.secondsAgo, 60);
  assert.deepEqual(again.pending(), []);
});

test("an app opened without signal shows what waits", async () => {
  const { state, open, sessions } = await away();
  await sessions.record(assignment(MASK, "op-a"));
  const again = await open();
  await settled();
  assert.equal(state.down, true);
  assert.deepEqual(waiting(again), [["op-a", "waiting"]]);
});

test("any answer of the server sends what waits", async () => {
  const { state, sessions } = await away();
  await sessions.record(assignment(MASK, "op-a"));
  signalBack(state, 60_000);
  await sessions.ask(`${BASE}/places`, (body) => body);
  await settled();
  assert.deepEqual(posted(state), ["op-a"]);
});

test("a movement the server took is known to the copy though signal goes at once", async () => {
  const { state, open } = await phone();
  const sessions = await open();
  await sessions.takeCopy(ORGANIZATION);
  const taken = state.reply;
  state.reply = (path, sent) => {
    // Gone before the copy can be taken again.
    state.down = true;
    return taken(path, sent);
  };
  await sessions.record(assignment(MASK, "op-a"));
  state.time += 60_000;
  const { loadSheet } = await sheet();
  const held = await loadSheet(sessions.ask, ORGANIZATION, MASK, "Operador");
  assert.equal(held.actions.giveBack, true);
  await sessions.record(giveBack(MASK, "op-r"));
  state.reply = taken;
  signalBack(state);
  await sessions.sync();
  assert.equal(state.posts[1].body.after, "op-a");
});

test("asked to send several times at once, each thing is sent once", async () => {
  const { state, sessions } = await away();
  await sessions.record(assignment(MASK, "op-a"));
  signalBack(state);
  await Promise.all([
    sessions.sync(),
    sessions.sync(),
    sessions.record(inspection(AXE, "op-b")),
  ]);
  assert.deepEqual(posted(state), ["op-a", "op-b"]);
});

test("what is older than the server takes is told, not sent", async () => {
  const { state, sessions } = await away();
  await sessions.record(assignment(MASK, "op-a"));
  signalBack(state, 31 * 24 * 60 * 60 * 1000);
  await sessions.sync();
  assert.deepEqual(state.posts, []);
  assert.deepEqual(sessions.pending()[0].refusal, {
    status: 400,
    reason: "too-old",
  });
});

test("a session ended keeps what waits", async () => {
  const { state, sessions, copy } = await away();
  await sessions.record(assignment(MASK, "op-a"));
  signalBack(state);
  state.ended = true;
  await sessions.sync();
  assert.equal(sessions.current().status, "signed-out");
  const [kept] = await copy.outbox.all("account-1");
  assert.equal(kept.status, "waiting");
});

test("nothing is sent under the session of another account", async () => {
  const { state, sessions } = await away();
  await sessions.record(assignment(MASK, "op-a"));
  await sessions.record(inspection(AXE, "op-b"));
  signalBack(state);
  let release;
  const held = new Promise((resolve) => {
    release = resolve;
  });
  state.before = async (path) => {
    if (path === moves(MASK)) await held;
  };
  const sending = sessions.sync();
  await settled();
  await sessions.signOut();
  state.account = "account-2";
  await sessions.signIn("b@example.test", "secret");
  release();
  await sending;
  await settled();
  assert.deepEqual(posted(state), ["op-a"]);
});

test("what was not applied stays until discarded; what waits cannot be", async () => {
  const { state, sessions } = await away();
  await sessions.record(assignment(MASK, "op-a"));
  await sessions.record(inspection(AXE, "op-b"));
  state.reply = (path, sent) =>
    sent.operationId === "op-a" ? refusal(400, "No") : [502, {}];
  signalBack(state);
  await sessions.sync();
  await sessions.discard("op-b");
  assert.deepEqual(waiting(sessions), [
    ["op-a", "refused"],
    ["op-b", "waiting"],
  ]);
  await sessions.discard("op-a");
  assert.deepEqual(waiting(sessions), [["op-b", "waiting"]]);
});

test("a copy that could not be taken is said", async () => {
  const { state, open } = await phone();
  const sessions = await open();
  let failed = 0;
  const count = () => (failed += 1);
  await sessions.takeCopy(ORGANIZATION, count);
  assert.equal(failed, 0);
  delete state.answers[`${BASE}/places`];
  await sessions.takeCopy(ORGANIZATION, count);
  assert.equal(failed, 1);
});

test("where nothing can be kept, it is recorded as with signal only", async () => {
  const { createClient } = await client();
  const { createSessionController } = await session();
  const { createCopy } = await copies();
  const { state, fetcher, store } = world();
  const db = database();
  const broken = {
    ...db,
    withExclusiveTransactionAsync: async () => {
      throw new Error("The disk is full");
    },
  };
  const sessions = createSessionController(
    createClient("http://server.test", { fetcher }),
    store,
    { copy: createCopy(async () => broken) },
  );
  await sessions.open();
  const outcome = await sessions.record(assignment(MASK, "op-a"));
  assert.equal(outcome.status, "sent");
  state.down = true;
  await assert.rejects(sessions.record(assignment(MASK, "op-b")), {
    status: null,
  });
});

test("why something was not applied is told in words", async () => {
  const { actionProblem, outcomeSaid, unsentSaid } =
    await import("../apps/mobile/src/session/messages.ts");
  const told = (status, refusal) =>
    actionProblem({ kind: "assignment", status, refusal });
  assert.equal(
    told("review", { status: 409, reason: "The asset is already assigned" }),
    "El activo ya estaba asignado. Quedó para revisión en la web.",
  );
  assert.equal(
    told("refused", { status: 409, reason: "The asset is already assigned" }),
    "No se registró. El activo ya estaba asignado.",
  );
  assert.equal(
    told("refused", { status: 403 }),
    "No se registró. Su cuenta no tiene permiso para registrarlo.",
  );
  assert.equal(
    told("refused", { status: 404 }),
    "No se registró. Ya no existe en el servidor.",
  );
  assert.equal(
    told("refused", { status: 400 }),
    "No se registró. El servidor no aceptó los datos.",
  );
  assert.equal(
    told("refused", { status: 400, reason: "too-old" }),
    "No se envió: pasaron más de 30 días sin poder enviarlo.",
  );
  assert.equal(
    outcomeSaid({ status: "waiting" }, () => "Listo."),
    "Quedó guardado en este teléfono. Se enviará cuando haya conexión con el servidor.",
  );
  assert.equal(
    outcomeSaid({ status: "sent", value: {} }, () => "Listo."),
    "Listo.",
  );
  assert.equal(unsentSaid(1), "1 registro sin enviar");
  assert.equal(unsentSaid(3), "3 registros sin enviar");
});

test("a refusal that cannot be noted does not set off sending without end", async () => {
  const { createClient } = await client();
  const { createSessionController } = await session();
  const { createCopy } = await copies();
  const { state, fetcher, store } = world();
  const db = database();
  let full = false;
  const filling = {
    ...db,
    withExclusiveTransactionAsync: async (task) => {
      if (full) throw new Error("The disk is full");
      return db.withExclusiveTransactionAsync(task);
    },
  };
  const sessions = createSessionController(
    createClient("http://server.test", { fetcher }),
    store,
    { copy: createCopy(async () => filling) },
  );
  await sessions.open();
  state.down = true;
  await sessions.record(assignment(MASK, "op-a"));
  full = true;
  state.down = false;
  state.reply = () => refusal(403, "No");
  await sessions.sync();
  await settled();
  assert.deepEqual(posted(state), ["op-a"]);
});
