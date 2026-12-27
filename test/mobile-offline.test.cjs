// Reading without signal: the copy the phone app keeps.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { test } = require("node:test");
const {
  sheet,
  field,
  label,
  ORGANIZATION,
  AXE,
  CART,
  MASK,
  TOKEN,
  BASE,
  START,
  answerFor,
  axe,
  checklist,
  mask,
  warning,
  phone,
} = require("../scripts/fixtures/mobile-phone.cjs");
const { setTimeout } = globalThis;

const taken = new Date(START).toISOString();
const rows = (read) =>
  Object.fromEntries(read.rows.map(({ label, value }) => [label, value]));

test("without signal the copy answers what was read with it", async () => {
  const { loadSheet } = await sheet();
  const { loadPeople, loadDestinations, loadChecklist } = await field();
  const { openLabel } = await label();
  const { state, open } = await phone();
  const sessions = await open();
  assert.equal(await sessions.takeCopy(ORGANIZATION), taken);
  let reading;
  const read = () => {
    reading = sessions.reading();
    return loadSheet(reading.ask, ORGANIZATION, AXE, "Operador");
  };
  const online = await read();
  assert.equal(reading.from(), null);

  state.down = true;
  const offline = await read();
  // The current value is the one thing the copy does not keep.
  assert.deepEqual(rows(offline), {
    ...rows(online),
    "Valor actual": "No disponible",
  });
  assert.equal(
    rows(offline).Asignación.startsWith("Asignado a Ana Soto"),
    true,
  );
  assert.equal(
    rows(offline).Lugar,
    "Dentro del carro B-1 (Carro 1) · Estante 3",
  );
  assert.deepEqual(offline.actions, online.actions);
  assert.equal(reading.from(), taken);

  assert.deepEqual(await openLabel(sessions.ask, `https://x.test/q/${TOKEN}`), {
    found: { organizationId: ORGANIZATION, assetId: AXE },
  });
  const people = await loadPeople(sessions.ask, ORGANIZATION, AXE);
  assert.deepEqual(
    people.map(({ name }) => name),
    ["Ana Soto"],
  );
  const destinations = await loadDestinations(sessions.ask, ORGANIZATION, AXE);
  assert.deepEqual(
    destinations.carts.map(({ id }) => id),
    [CART],
  );
  assert.equal(destinations.places.length, 1);
  assert.deepEqual(
    await loadChecklist(sessions.ask, ORGANIZATION, MASK),
    checklist,
  );
  assert.equal(await loadChecklist(sessions.ask, ORGANIZATION, CART), null);

  // What the copy has not got is not answered, and nothing is made up.
  const unknown = "0190a1b2-0000-4000-8000-000000000009";
  await assert.rejects(loadSheet(sessions.ask, ORGANIZATION, unknown), {
    status: null,
  });
  const lost = await openLabel(
    sessions.ask,
    `https://x.test/q/${"z".repeat(21)}Q`,
  );
  assert.equal("problem" in lost, true);

  state.down = false;
  state.time += 60_000;
  await read();
  assert.equal(reading.from(), null);

  // A server that answers that it cannot answer is as good as none.
  state.broken = true;
  assert.equal((await read()).name, "Hacha");
  assert.equal(reading.from(), taken);
});

test("a server that did not answer is not waited for again at once", async () => {
  const { loadSheet } = await sheet();
  const { state, open } = await phone();
  const sessions = await open();
  await sessions.takeCopy(ORGANIZATION);
  state.down = true;
  const read = () => loadSheet(sessions.ask, ORGANIZATION, AXE, "Operador");
  await read();

  state.asked.length = 0;
  state.time += 29_000;
  await read();
  assert.deepEqual(state.asked, []);

  state.time += 2_000;
  state.down = false;
  const { rows: online } = await read();
  assert.ok(state.asked.length > 0);
  assert.ok(online.some(({ value }) => value === "$36.000"));
});

test("the copy is replaced whole, or not at all", async () => {
  const { loadSheet } = await sheet();
  const { state, open, copy } = await phone();
  const sessions = await open();
  await sessions.takeCopy(ORGANIZATION);

  state.time += 60_000;
  state.answers[`${BASE}/offline/assets`] = {
    assets: [{ ...axe, name: "Otra", holder: null, lastOperationId: null }],
  };
  delete state.answers[`${BASE}/places`];
  assert.equal(await sessions.takeCopy(ORGANIZATION), taken);
  state.down = true;
  const kept = await loadSheet(sessions.ask, ORGANIZATION, AXE);
  assert.equal(kept.name, "Hacha");
  // Nor without signal.
  assert.equal(await sessions.takeCopy(ORGANIZATION), taken);
  assert.equal(await copy.takenAt("account-1", ORGANIZATION), taken);
});

test("signing out, or the server ending the session, erases the copy", async () => {
  const { state, open, copy } = await phone();
  const sessions = await open();
  await sessions.takeCopy(ORGANIZATION);
  await sessions.signOut();
  assert.equal(await copy.takenAt("account-1", ORGANIZATION), null);
  assert.equal(await copy.keptSession(), null);

  await sessions.signIn("a@example.test", "secret");
  await sessions.takeCopy(ORGANIZATION);
  state.ended = true;
  await assert.rejects(
    sessions.ask("/anything", () => undefined),
    { status: 403 },
  );
  assert.deepEqual(sessions.current(), { status: "signed-out", ended: true });
  assert.equal(await copy.takenAt("account-1", ORGANIZATION), null);
  assert.equal(await copy.keptSession(), null);
});

test("a copy erased while it is being taken stays erased", async () => {
  const { state, open, copy } = await phone();
  const sessions = await open();
  let leave;
  // The last thing asked for, so that everything has arrived when it does.
  state.before = async (path) => {
    if (path === `${BASE}/maintenance/checklists/trucks`) await leave;
  };
  let release;
  leave = new Promise((resolve) => {
    release = resolve;
  });
  const taking = sessions.takeCopy(ORGANIZATION);
  await new Promise((resolve) => setTimeout(resolve, 10));
  await sessions.signOut();
  release();
  await taking;
  assert.equal(await copy.takenAt("account-1", ORGANIZATION), null);
});

test("without signal the app opens with the last session it was told", async () => {
  const { state, open } = await phone();
  state.down = true;
  assert.deepEqual((await open()).current(), { status: "unreachable" });

  state.down = false;
  await open();
  state.down = true;
  assert.deepEqual((await open()).current(), {
    status: "signed-in",
    ...answerFor("account-1"),
  });
});

test("the copy belongs to the account that took it", async () => {
  const { state, open, copy } = await phone();
  const sessions = await open();
  await sessions.takeCopy(ORGANIZATION);
  assert.equal(await copy.takenAt("account-2", ORGANIZATION), null);
  assert.equal(await copy.answer("account-2", `${BASE}/people`), undefined);
  // A session of another account leaves nothing of the one before.
  state.account = "account-2";
  await open();
  assert.equal(await copy.takenAt("account-1", ORGANIZATION), null);
});

test("what was recorded is in the copy without opening anything again", async () => {
  const { state, open, copy } = await phone();
  const sessions = await open();
  await sessions.takeCopy(ORGANIZATION);
  state.time += 60_000;
  await sessions.record({
    operationId: "op-new",
    organizationId: ORGANIZATION,
    assetId: MASK,
    kind: "assignment",
    body: { operationId: "op-new", kind: "assignment", personId: "ana" },
  });
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(
    await copy.takenAt("account-1", ORGANIZATION),
    new Date(state.time).toISOString(),
  );
});

test("an organization the person left loses its copy", async () => {
  const { state, open, copy } = await phone();
  const sessions = await open();
  await sessions.takeCopy(ORGANIZATION);
  state.organizations = [];
  await open();
  assert.equal(await copy.takenAt("account-1", ORGANIZATION), null);
});

test("a slower, older copy does not replace a newer one", async () => {
  const { state, open, copy } = await phone();
  const sessions = await open();
  let release;
  const held = new Promise((resolve) => {
    release = resolve;
  });
  let first = true;
  state.before = async (path) => {
    if (path === `${BASE}/people` && first) {
      first = false;
      await held;
    }
  };
  const older = sessions.takeCopy(ORGANIZATION);
  await new Promise((resolve) => setTimeout(resolve, 10));
  state.time += 60_000;
  const newer = new Date(state.time).toISOString();
  assert.equal(await sessions.takeCopy(ORGANIZATION), newer);
  state.time += 60_000;
  release();
  await older;
  assert.equal(await copy.takenAt("account-1", ORGANIZATION), newer);
});

test("what is erased is not left in the database file", async () => {
  const { open, file } = await phone();
  const sessions = await open();
  await sessions.takeCopy(ORGANIZATION);
  const kept = () => fs.readFileSync(file, "utf8");
  assert.ok(kept().includes("Ana Soto"));
  await sessions.signOut();
  assert.equal(kept().includes("Ana Soto"), false);
  assert.equal(kept().includes("account-1@example.test"), false);
});

test("a second organization of the account is kept beside the first", async () => {
  const { state, open, copy } = await phone();
  const other = "0190a1b2-0000-4000-8000-0000000000a1";
  state.organizations = [
    ...answerFor("account-1").organizations,
    { id: other, name: "Segunda Compañía", role: "Operador" },
  ];
  for (const [name, body] of Object.entries({
    "offline/assets": { assets: [] },
    categories: { categories: [] },
    places: { places: [] },
    people: { people: [] },
  }))
    state.answers[`/organizations/${other}/${name}`] = body;
  const sessions = await open();
  assert.equal(await sessions.takeCopy(ORGANIZATION), taken);
  assert.equal(await sessions.takeCopy(other), taken);
  assert.equal(await copy.takenAt("account-1", ORGANIZATION), taken);
});

test("a server that has answered since is asked again at once", async () => {
  const { loadSheet } = await sheet();
  const { state, open } = await phone();
  const sessions = await open();
  await sessions.takeCopy(ORGANIZATION);
  state.down = true;
  await loadSheet(sessions.ask, ORGANIZATION, AXE, "Operador");
  state.down = false;
  await sessions.takeCopy(ORGANIZATION);
  const reading = sessions.reading();
  await loadSheet(reading.ask, ORGANIZATION, AXE, "Operador");
  assert.equal(reading.from(), null);
});

test("an organization the server no longer gives loses its copy", async () => {
  const { state, open, copy } = await phone();
  const sessions = await open();
  await sessions.takeCopy(ORGANIZATION);
  // Removed from it: the API answers 404 to a non member.
  state.organizations = [];
  delete state.answers[`${BASE}/offline/assets`];
  await sessions.takeCopy(ORGANIZATION);
  assert.equal(await copy.takenAt("account-1", ORGANIZATION), null);
});

test("a copy of an organization left while it was taken is not written", async () => {
  const { state, open, copy } = await phone();
  const sessions = await open();
  let release;
  const held = new Promise((resolve) => {
    release = resolve;
  });
  state.before = async (path) => {
    if (path === `${BASE}/maintenance/checklists/trucks`) await held;
  };
  const taking = sessions.takeCopy(ORGANIZATION);
  await new Promise((resolve) => setTimeout(resolve, 10));
  state.organizations = [];
  await open();
  release();
  await taking;
  state.organizations = undefined;
  await open();
  assert.equal(await copy.takenAt("account-1", ORGANIZATION), null);
});

test("opening without a token leaves no copy", async () => {
  const { state, open, copy } = await phone();
  const sessions = await open();
  await sessions.takeCopy(ORGANIZATION);
  state.token = null;
  assert.equal((await open()).current().status, "signed-out");
  assert.equal(await copy.takenAt("account-1", ORGANIZATION), null);
  assert.equal(await copy.keptSession(), null);
});

test("a refusal that arrives after signing out does not undo signing in", async () => {
  const { state, open } = await phone();
  const sessions = await open();
  const hold = () => {
    let release;
    const held = new Promise((resolve) => {
      release = resolve;
    });
    return { held, release };
  };
  const copying = hold();
  const signing = hold();
  delete state.answers[`${BASE}/offline/assets`];
  state.before = async (path) => {
    if (path === `${BASE}/offline/assets`) await copying.held;
    if (path === "/login/token") await signing.held;
  };
  const taking = sessions.takeCopy(ORGANIZATION);
  await new Promise((resolve) => setTimeout(resolve, 10));
  await sessions.signOut();
  const signed = sessions.signIn("a@example.test", "secret");
  await new Promise((resolve) => setTimeout(resolve, 10));
  copying.release();
  await taking;
  signing.release();
  await signed;
  assert.equal(sessions.current().status, "signed-in");
});

test("any read that finds the person gone drops the copy", async () => {
  const { openLabel } = await label();
  const { state, open, copy } = await phone();
  const sessions = await open();
  await sessions.takeCopy(ORGANIZATION);
  state.organizations = [];
  delete state.answers[`/qr/${TOKEN}`];
  await openLabel(sessions.ask, `https://x.test/q/${TOKEN}`);
  assert.equal(await copy.takenAt("account-1", ORGANIZATION), null);
});

test("a keychain that does not answer does not cost the copy", async () => {
  const { state, open, copy } = await phone();
  const sessions = await open();
  await sessions.takeCopy(ORGANIZATION);
  state.locked = true;
  assert.equal((await open()).current().status, "signed-out");
  assert.equal(await copy.takenAt("account-1", ORGANIZATION), taken);
});

test("the session is asked again once the server answers after opening without it", async () => {
  const { state, open } = await phone();
  await open();
  state.down = true;
  const sessions = await open();
  state.down = false;
  state.organizations = [
    { id: ORGANIZATION, name: "Primera Compañía", role: "Consulta" },
  ];
  await sessions.ask(`${BASE}/places`, (body) => body);
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(sessions.current().organizations[0].role, "Consulta");

  // Once it has been said, it is not asked about at every read.
  state.asked.length = 0;
  await sessions.ask(`${BASE}/places`, (body) => body);
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.deepEqual(state.asked, [`${BASE}/places`]);
});

const notices = () => import("../apps/mobile/src/alerts/notices.ts");

test("the warnings are worded and grouped as on the web", async () => {
  const { loadNotices } = await notices();
  const { state, open } = await phone();
  const sessions = await open();
  const sections = await loadNotices(sessions.ask, ORGANIZATION);
  assert.deepEqual(
    sections.map(({ title, count, notices }) => ({
      title,
      count,
      notices: notices.map(({ assetId, asset, plan, said }) => ({
        assetId,
        asset,
        plan,
        said,
      })),
    })),
    [
      {
        title: "Mantenciones",
        count: "1 aviso",
        notices: [
          {
            assetId: MASK,
            asset: "M-01 — Máscara",
            plan: "Prueba hidrostática",
            said: "Vence el 30-12-2026.",
          },
        ],
      },
      {
        title: "Préstamos no devueltos",
        count: "1 aviso",
        notices: [
          {
            assetId: AXE,
            asset: "H-01 — Hacha",
            plan: null,
            said: "Debía devolverse el 01-04-2026.",
          },
        ],
      },
    ],
  );

  // With signal they are asked anew each time.
  state.answers[`${BASE}/alerts`] = {
    alerts: [
      warning("INSPECCION", "VENCIDO", mask, "2026-12-27"),
      warning("VENCIMIENTO", "DIAS_15", mask, "2027-01-05"),
      warning("VENCIMIENTO", "VENCIDO", axe, "2026-12-01"),
    ],
  };
  assert.deepEqual(
    (await loadNotices(sessions.ask, ORGANIZATION)).map(
      ({ title, count, notices }) => [
        title,
        count,
        notices.map(({ said }) => said),
      ],
    ),
    [
      [
        "Inspecciones con falla crítica",
        "1 aviso",
        ["Falló la inspección del 27-12-2026."],
      ],
      [
        "Activos por vencer o vencidos",
        "2 avisos",
        ["Vence el 05-01-2027.", "Venció el 01-12-2026."],
      ],
    ],
  );
  const keys = (await loadNotices(sessions.ask, ORGANIZATION)).flatMap(
    ({ notices }) => notices.map(({ key }) => key),
  );
  assert.equal(new Set(keys).size, 3);
});

test("without signal the warnings are those taken with the copy", async () => {
  const { loadNotices } = await notices();
  const { state, open } = await phone();
  const sessions = await open();
  await sessions.takeCopy(ORGANIZATION);
  const online = await loadNotices(sessions.ask, ORGANIZATION);
  state.down = true;
  const reading = sessions.reading();
  assert.deepEqual(await loadNotices(reading.ask, ORGANIZATION), online);
  assert.equal(reading.from(), taken);
});

test("warnings that cannot be read do not keep the copy from being taken", async () => {
  const { loadSheet } = await sheet();
  const { loadNotices } = await notices();
  const { state, open } = await phone();
  const sessions = await open();
  await sessions.takeCopy(ORGANIZATION);

  delete state.answers[`${BASE}/alerts`];
  state.time += 60_000;
  const anew = new Date(state.time).toISOString();
  let failed = false;
  assert.equal(
    await sessions.takeCopy(ORGANIZATION, () => (failed = true)),
    anew,
  );
  assert.equal(failed, false);

  state.down = true;
  const reading = sessions.reading();
  await loadSheet(reading.ask, ORGANIZATION, AXE, "Operador");
  assert.equal(reading.from(), anew);
  // Those of the copy before would pass for current: none are kept.
  await assert.rejects(loadNotices(sessions.ask, ORGANIZATION), {
    status: null,
  });
});

test("slow warnings do not cost the copy when the signal is lost meanwhile", async () => {
  const { state, open } = await phone();
  const sessions = await open();
  state.before = async (path) => {
    if (path !== `${BASE}/alerts`) return;
    const pause = () => new Promise((resolve) => setTimeout(resolve, 1));
    // The signal is lost once the rest of the copy has been answered, the
    // checklists last. Given up on, so that a copy that waits for the warnings
    // before asking for them fails and does not hang.
    const last = `${BASE}/maintenance/checklists/trucks`;
    for (let tries = 0; tries < 500 && !state.asked.includes(last); tries += 1)
      await pause();
    await pause();
    state.down = true;
  };
  assert.equal(await sessions.takeCopy(ORGANIZATION), taken);
});

test("signing out overwrites the warnings kept", async () => {
  const { open, file } = await phone();
  const sessions = await open();
  await sessions.takeCopy(ORGANIZATION);
  assert.ok(fs.readFileSync(file).includes("Prueba hidrostática"));
  await sessions.signOut();
  assert.ok(!fs.readFileSync(file).includes("Prueba hidrostática"));
});

test("warnings that answer after signing out are not written", async () => {
  const { state, open, file } = await phone();
  const sessions = await open();
  let release;
  state.before = async (path) => {
    if (path === `${BASE}/alerts`)
      await new Promise((resolve) => (release = resolve));
  };
  const taking = sessions.takeCopy(ORGANIZATION);
  await new Promise((resolve) => setTimeout(resolve, 30));
  await sessions.signOut();
  release();
  assert.equal(await taking, null);
  assert.ok(!fs.readFileSync(file).includes("Prueba hidrostática"));
});

test("an address that names no organization is not asked about", async () => {
  const { loadNotices } = await notices();
  const { state, open } = await phone();
  const sessions = await open();
  state.asked.length = 0;
  await assert.rejects(loadNotices(sessions.ask, "../session"), {
    status: 404,
  });
  assert.deepEqual(state.asked, []);
});
