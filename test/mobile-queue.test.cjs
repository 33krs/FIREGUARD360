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
  CART,
  BASE,
  field,
  answerFor,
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

const stuck = (sessions) =>
  sessions
    .pending()
    .filter(({ stuck }) => stuck)
    .map(({ operationId }) => operationId);
/** The server fails on those operations and takes the rest. */
const failing = (state, ...operationIds) => {
  const taking = state.reply;
  state.reply = (path, sent) =>
    operationIds.includes(sent.operationId) ? [500, {}] : taking(path, sent);
  return () => (state.reply = taking);
};

test("when the server cannot be asked, the rest waits", async () => {
  // A page of a network's own door, which is not JSON, is no answer either.
  const answers = [[200], [408], [429], [502], [503], [504]];
  for (const [status] of answers) {
    const { state, sessions } = await away();
    await sessions.record(assignment(MASK, "op-a"));
    await sessions.record(inspection(AXE, "op-b"));
    state.reply = () => [status, status === 200 ? undefined : {}];
    signalBack(state);
    await sessions.sync();
    assert.deepEqual(posted(state), ["op-a"], `${status}`);
    assert.deepEqual(waiting(sessions), [
      ["op-a", "waiting"],
      ["op-b", "waiting"],
    ]);
    assert.deepEqual(stuck(sessions), [], `${status}`);
  }
});

test("what the server fails on does not hold back the other assets", async () => {
  // A server error, and answers of the server the app cannot read.
  for (const status of [500, 200, 201]) {
    const { state, sessions } = await away();
    await sessions.record(assignment(MASK, "op-a"));
    await sessions.record(giveBack(AXE, "op-r"));
    await sessions.record(inspection(MASK, "op-i"));
    const taking = state.reply;
    state.reply = (path, sent) =>
      sent.operationId === "op-a" ? [status, {}] : taking(path, sent);
    signalBack(state);
    await sessions.sync();
    // What was done to the same asset waits behind it, in order.
    assert.deepEqual(posted(state), ["op-a", "op-r"], `${status}`);
    assert.deepEqual(waiting(sessions), [
      ["op-a", "waiting"],
      ["op-i", "waiting"],
    ]);
    assert.deepEqual(stuck(sessions), ["op-a"], `${status}`);

    // It is tried again, and once taken what waited behind it goes too.
    state.reply = taking;
    await sessions.sync();
    assert.deepEqual(posted(state).slice(2), ["op-a", "op-i"], `${status}`);
    assert.deepEqual(waiting(sessions), []);
  }
});

test("one the server fails on can be discarded, and the next goes after what it did", async () => {
  const { state, sessions, read } = await away();
  await sessions.record(giveBack(AXE, "op-r"));
  await sessions.record(assignment(AXE, "op-a"));
  failing(state, "op-r");
  signalBack(state);
  await sessions.sync();
  assert.deepEqual(stuck(sessions), ["op-r"]);

  await sessions.discard("op-r");
  await settled();
  assert.deepEqual(waiting(sessions), []);
  assert.deepEqual(posted(state), ["op-r", "op-a"]);
  // The server never recorded the return: the last one it knows is before it.
  assert.equal(state.posts[1].body.after, "op-1");
  assert.ok(await read(AXE));
});

test("an answer that could not be read may have been recorded: the next still goes after it", async () => {
  const { state, sessions } = await away();
  await sessions.record(giveBack(AXE, "op-r"));
  await sessions.record(assignment(AXE, "op-a"));
  const taking = state.reply;
  state.reply = (path, sent) =>
    sent.operationId === "op-r" ? [201, {}] : taking(path, sent);
  signalBack(state);
  await sessions.sync();
  await sessions.discard("op-r");
  await settled();
  assert.equal(state.posts.at(-1).body.after, "op-r");
});

test("one stuck does not make the next record of another asset a late one", async () => {
  const { state, sessions } = await away();
  await sessions.record(assignment(MASK, "op-a"));
  failing(state, "op-a");
  signalBack(state);
  await sessions.sync();

  const outcome = await sessions.record(giveBack(AXE, "op-r"));
  assert.equal(outcome.status, "sent");
  assert.equal("secondsAgo" in state.posts.at(-1).body, false);
  assert.deepEqual(waiting(sessions), [["op-a", "waiting"]]);

  // Of the same asset, it waits behind the stuck one.
  const behind = await sessions.record(inspection(MASK, "op-i"));
  assert.equal(behind.status, "waiting");
});

test("discarding stuck ones one by one keeps the order of what is left", async () => {
  const { state, sessions } = await away();
  await sessions.record(giveBack(AXE, "op-r1"));
  await sessions.record(assignment(AXE, "op-a"));
  await sessions.record(giveBack(AXE, "op-r2"));
  failing(state, "op-r1", "op-a");
  signalBack(state);
  await sessions.sync();
  // What only waits behind is not discarded.
  await sessions.discard("op-a");
  assert.equal(sessions.pending().length, 3);

  await sessions.discard("op-r1");
  await settled();
  await sessions.discard("op-a");
  await settled();
  assert.deepEqual(waiting(sessions), []);
  assert.equal(state.posts.at(-1).body.operationId, "op-r2");
  assert.equal(state.posts.at(-1).body.after, "op-1");
});

test("one being sent is not discarded until what comes of it is known", async () => {
  for (const failsAgain of [false, true]) {
    const { state, sessions } = await away();
    await sessions.record(giveBack(AXE, "op-r"));
    await sessions.record(assignment(AXE, "op-a"));
    const recover = failing(state, "op-r");
    signalBack(state);
    await sessions.sync();
    if (!failsAgain) recover();
    // The answer to the next try is slow.
    let answer;
    const slow = new Promise((resolve) => (answer = resolve));
    state.before = (path) => (path === moves(AXE) ? slow : undefined);
    const sending = sessions.sync();
    await settled();
    const discarding = sessions.discard("op-r");
    await settled();
    state.before = async () => {};
    answer();
    await Promise.all([sending, discarding]);
    await settled();
    assert.deepEqual(posted(state).slice(1), ["op-r", "op-a"], `${failsAgain}`);
    // Taken after all, what came after it still goes after it.
    assert.equal(
      state.posts.at(-1).body.after,
      failsAgain ? "op-1" : "op-r",
      `${failsAgain}`,
    );
    assert.deepEqual(waiting(sessions), []);
  }
});

test("after a try with no answer it may have been taken: it is not discarded", async () => {
  const { state, sessions } = await away();
  await sessions.record(giveBack(AXE, "op-r"));
  failing(state, "op-r");
  signalBack(state);
  await sessions.sync();
  state.down = true;
  await sessions.sync();
  assert.deepEqual(stuck(sessions), []);
  await sessions.discard("op-r");
  assert.deepEqual(waiting(sessions), [["op-r", "waiting"]]);
  // Failing again, it can be.
  signalBack(state);
  await sessions.sync();
  assert.deepEqual(stuck(sessions), ["op-r"]);
});

test("discarding one the server may have taken takes the copy anew", async () => {
  const { state, sessions } = await away();
  await sessions.record(giveBack(AXE, "op-r"));
  state.reply = () => [201, {}];
  signalBack(state);
  await sessions.sync();
  await settled();
  const before = state.asked.length;
  await sessions.discard("op-r");
  await settled();
  assert.ok(state.asked.slice(before).includes(`${BASE}/offline/assets`));
});

test("behind a stuck one, what cannot be sent goes late, saying what was known", async () => {
  const { state, sessions } = await away();
  await sessions.record(assignment(MASK, "op-a"));
  let status = 500;
  const taking = state.reply;
  state.reply = (path, sent) =>
    sent.operationId === "op-a" ? [status, {}] : taking(path, sent);
  signalBack(state);
  await sessions.sync();

  status = 503;
  const outcome = await sessions.record(giveBack(AXE, "op-r"));
  assert.equal(outcome.status, "waiting");

  status = 500;
  state.time += 5_000;
  await sessions.sync();
  const sent = state.posts.find(({ body }) => body.operationId === "op-r");
  assert.equal(sent.body.secondsAgo, 5);
  assert.equal(sent.body.after, "op-1");
});

test("a stuck one stays its own account's", async () => {
  const { state, sessions } = await away();
  await sessions.record(assignment(MASK, "op-a"));
  state.reply = () => [500, {}];
  signalBack(state);
  await sessions.sync();
  await sessions.signOut();

  state.account = "account-2";
  await sessions.signIn("b@example.test", "x");
  await settled();
  await sessions.sync();
  assert.deepEqual(sessions.pending(), []);
  assert.ok(state.posts.every(({ account }) => account === "account-1"));

  await sessions.signOut();
  state.account = "account-1";
  await sessions.signIn("a@example.test", "x");
  await settled();
  assert.deepEqual(stuck(sessions), ["op-a"]);
});

test("what waits is told as such, and why when the server fails on it", async () => {
  const { waitingSaid } =
    await import("../apps/mobile/src/session/messages.ts");
  assert.equal(waitingSaid({}), "Sin enviar.");
  assert.equal(
    waitingSaid({ stuck: 500 }),
    "Sin enviar: el servidor no pudo procesarlo. Se volverá a intentar. Si sigue igual, puede descartarlo.",
  );
  assert.equal(
    waitingSaid({ stuck: 201 }),
    "Sin enviar: no se pudo leer la respuesta del servidor. Se volverá a intentar. Si sigue igual, puede descartarlo.",
  );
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

/** The history of an asset as the API answers it, ending in that operation. */
const lastMoved = (assetId, operationId) => ({
  holder: { personId: "ana", since: "2026-03-09T15:00:00.000Z", dueOn: null },
  movements: [
    {
      id: `made-${operationId}`,
      operationId,
      assetId,
      kind: "assignment",
      personId: "ana",
      from: null,
      to: null,
      dueOn: null,
      note: null,
      recordedAt: "2026-12-27T13:00:00.000Z",
    },
  ],
});

test("a movement goes after the last one its sheet was shown with", async () => {
  const { loadSheet } = await sheet();
  // With a copy taken before that movement, and with no copy at all.
  for (const copied of [true, false]) {
    const { state, open } = await phone();
    const sessions = await open();
    if (copied) await sessions.takeCopy(ORGANIZATION);
    // Recorded on the web since, and shown by the sheet read with signal.
    state.answers[moves(AXE)] = lastMoved(AXE, "op-2");
    await loadSheet(sessions.ask, ORGANIZATION, AXE, "Operador");
    state.down = true;
    await sessions.record(giveBack(AXE, "op-r"));
    const [kept] = sessions.pending();
    assert.match(kept.asset, /H-01/, `copy: ${copied}`);
    signalBack(state, 60_000);
    await sessions.sync();
    assert.equal(state.posts[0].body.after, "op-2", `copy: ${copied}`);
  }
});

test("without signal the sheet shows what it last showed with it", async () => {
  const { loadSheet } = await sheet();
  const { state, open } = await phone();
  const sessions = await open();
  await sessions.takeCopy(ORGANIZATION);
  // Given back and moved on the web since the copy was taken.
  state.answers[moves(AXE)] = { holder: null, movements: [] };
  state.answers[`${BASE}/assets/${AXE}`] = {
    asset: {
      ...state.answers[`${BASE}/assets/${AXE}`].asset,
      placeId: "shelf",
      containerId: null,
    },
  };
  await loadSheet(sessions.ask, ORGANIZATION, AXE, "Operador");
  state.down = true;
  state.time += 60_000;
  const seen = rows(
    await loadSheet(sessions.ask, ORGANIZATION, AXE, "Operador"),
  );
  assert.equal(seen["Asignación"], "No está asignado a nadie.");
  assert.equal(seen["Lugar"], "Estante 3");
});

test("what the server was sent is where the next one goes after, with no copy", async () => {
  const { createCopy } = await copies();
  const copy = createCopy(async () => database());
  await copy.keepSession(answerFor("account-1"));
  const read = `${BASE}/assets/${MASK}`;
  await copy.learner("account-1", `${read}/movements`)(lastMoved(MASK, "op-2"));
  await copy.outbox.add("account-1", giveBack(MASK, "op-r"), () => {});
  await copy.outbox.confirm("op-r");
  await copy.outbox.add("account-1", assignment(MASK, "op-a"), () => {});
  const [next] = await copy.outbox.all("account-1");
  assert.equal(next.after, "op-r");
});

test("a copy asked for before something was taken does not replace it", async () => {
  const { createCopy } = await copies();
  const copy = createCopy(async () => database());
  await copy.keepSession(answerFor("account-1"));
  await copy.outbox.add("account-1", assignment(MASK, "op-a"), () => {});
  const { state } = world();
  let release;
  const held = new Promise((resolve) => (release = resolve));
  const taking = copy.take("account-1", ORGANIZATION, async (path, readIt) => {
    await held;
    return readIt(state.answers[path]);
  });
  await copy.outbox.confirm("op-a");
  release();
  assert.equal(await taking, null);
});

test("what is left for review takes the copy anew", async () => {
  const { state, sessions } = await away();
  await sessions.record(assignment(MASK, "op-a"));
  signalBack(state);
  state.reply = () =>
    refusal(409, "The asset is already assigned", { kept: true });
  const before = state.asked.filter((path) => path.endsWith("/offline/assets"));
  await sessions.sync();
  await settled();
  const after = state.asked.filter((path) => path.endsWith("/offline/assets"));
  assert.equal(after.length, before.length + 1);
});

test("a keychain that does not answer does not refuse what waits", async () => {
  const { state, sessions } = await away();
  await sessions.record(assignment(MASK, "op-a"));
  signalBack(state);
  state.locked = true;
  await sessions.sync();
  assert.deepEqual(waiting(sessions), [["op-a", "waiting"]]);
  state.locked = false;
  await sessions.sync();
  assert.deepEqual(posted(state), ["op-a"]);
  assert.deepEqual(sessions.pending(), []);
});

test("what was asked is told whole, with names where they can be read", async () => {
  const { askedSaid } = await import("../apps/mobile/src/session/messages.ts");
  const { loadNames } = await field();
  const { open } = await phone();
  const sessions = await open();
  const actions = [
    action("assignment", MASK, "op-a", {
      kind: "assignment",
      personId: "ana",
      dueOn: "2026-12-31",
    }),
    giveBack(AXE, "op-r", { containerId: CART, note: "Con funda" }),
    giveBack(MASK, "op-s", { placeId: "shelf" }),
    giveBack(MASK, "op-t"),
    action(
      "inspection",
      MASK,
      "op-i",
      { results: [{ answer: "CUMPLE", note: "Mango gastado" }] },
      { items: ["Sin daños"] },
    ),
  ];
  const names = await loadNames(sessions.ask, actions);
  assert.deepEqual(
    actions.map((asked) => askedSaid(asked, names)),
    [
      ["Para Ana Soto", "Devolver el 31-12-2026"],
      ["Queda dentro de B-1 Carro 1", "Nota: Con funda"],
      ["Queda en Estante 3"],
      ["Queda donde estaba"],
      ["Sin daños: Cumple. Mango gastado"],
    ],
  );
  assert.deepEqual(
    actions.slice(0, 3).map((asked) => askedSaid(asked, {})[0]),
    [
      "Para una persona sin nombre disponible",
      "Queda dentro de un carro",
      "Queda en otro lugar",
    ],
  );
});

test("a kept refusal of what no longer exists says so", async () => {
  const { actionProblem } =
    await import("../apps/mobile/src/session/messages.ts");
  assert.equal(
    actionProblem({
      kind: "return",
      status: "review",
      refusal: { status: 404, reason: "Not Found" },
    }),
    "El activo u otro dato del registro ya no existe. Quedó para revisión en la web.",
  );
});

test("a late answer does not undo what the server has taken since", async () => {
  const { state, open } = await phone();
  const sessions = await open();
  await sessions.takeCopy(ORGANIZATION);
  state.down = true;
  await sessions.record(assignment(MASK, "op-a"));
  signalBack(state, 60_000);
  let release;
  const held = new Promise((resolve) => (release = resolve));
  // The history as it was before "op-a", answered after "op-a" was taken.
  state.answers[moves(MASK)] = { holder: null, movements: [] };
  let first = true;
  state.before = async (path) => {
    // No newer copy puts it right.
    if (path === `${BASE}/offline/assets`) throw new TypeError("No signal");
    // Only the read is held: the movement is posted to the same address.
    if (path === moves(MASK) && first) {
      first = false;
      await held;
    }
  };
  const reading = sessions.ask(moves(MASK), (body) => body);
  await settled();
  await sessions.sync();
  release();
  await reading;
  state.down = true;
  await sessions.record(giveBack(MASK, "op-r"));
  assert.equal(sessions.pending()[0].after, "op-a");
});

test("a refusal that may be an ended session waits until the server says", async () => {
  const { state, sessions } = await away();
  await sessions.record(assignment(MASK, "op-a"));
  signalBack(state);
  state.reply = () => refusal(403, "Forbidden");
  // The signal drops before the session can be asked about.
  state.before = async (path) => {
    if (path === "/session") throw new TypeError("Network request failed");
  };
  await sessions.sync();
  assert.deepEqual(waiting(sessions), [["op-a", "waiting"]]);
  // Answered and still signed in: the account may not record it.
  state.before = async () => {};
  await sessions.sync();
  assert.deepEqual(waiting(sessions), [["op-a", "refused"]]);
});
