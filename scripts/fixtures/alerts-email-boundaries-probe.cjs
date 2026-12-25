if (process.env.FIREGUARD_TEST_ISOLATED !== "1") {
  throw new Error("An explicitly isolated test database is required");
}
// Fail unless the last line is reached: an event loop that empties early would
// otherwise exit as a success.
process.exitCode = 1;
// Boundaries of the summary email (S4, S6.5, S8, S9): every kind read from the
// database, one organization per email, only what the run added, recipients
// fixed at the run, claims of a slow or interrupted send, growing waits, what
// the API's role may write, a stop during a send and a server without SMTP.
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const path = require("node:path");
const console = require("node:console");
const { setTimeout: delay } = require("node:timers/promises");
const root = process.env.RUNTIME_DIR;
const load = (file) => require(path.join(root, file));
const { createDatabaseClient } = load("common/database.js");
const { enterOrganization, inOrganization } = load(
  "common/organization-scope.js",
);
const { raiseAlerts } = load("modules/alertas/aplicacion/raise.js");
const { deliverAlertEmail } = load("modules/alertas/aplicacion/delivery.js");
const { buildAlertMessage } = load("modules/alertas/aplicacion/message.js");
const { removeMember, changeMemberRole } = load(
  "modules/organizaciones/aplicacion/members.js",
);
const clock = load("common/clock.js");
const { createApp } = load("app.js");
const { startSmtpServer } = require("./smtp-test-server.cjs");

const TODAY = "2032-03-10";
const day = (offset) => {
  const date = new Date(`${TODAY}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + offset);
  return date.toISOString().slice(0, 10);
};
const date = (offset) => new Date(`${day(offset)}T00:00:00Z`);
const SMTP_PASSWORD = "boundaries-do-not-log";

const db = createDatabaseClient(process.env.DATABASE_URL);

async function account() {
  const email = `${randomUUID()}@example.test`;
  const { id } = await db.account.create({ data: { emailCanonical: email } });
  return { accountId: id, email };
}

async function organization() {
  const name = `boundaries ${randomUUID()}`;
  const { id } = await db.organization.create({ data: { name } });
  const owned = { organizationId: id };
  const category = await db.category.create({
    data: { ...owned, group: "EppEra", name: "C", nameKey: randomUUID() },
  });
  const place = await db.place.create({
    data: { ...owned, name: "P", nameKey: randomUUID() },
  });
  const asset = async (fields = {}) => {
    const code = randomUUID().slice(0, 13);
    const created = await db.asset.create({
      data: {
        ...owned,
        code,
        codeKey: randomUUID(),
        name: "Casco",
        categoryId: category.id,
        placeId: place.id,
        state: "OPERATIVO",
        qrToken: randomUUID(),
        ...fields,
      },
    });
    return { id: created.id, code };
  };
  const expired = () => asset({ expiryDate: date(-1) });
  const member = async (role, existing) => {
    const identity = existing ?? (await account());
    const user = await db.user.create({
      data: { ...owned, accountId: identity.accountId, role },
    });
    return { ...identity, id: user.id };
  };
  return { id, name, owned, asset, expired, member };
}

/** A sender that keeps what it was given. */
function outbox() {
  const sent = [];
  const failures = [];
  const deliver = (appDb, send) =>
    deliverAlertEmail(
      appDb,
      { send: send ?? (async (message) => void sent.push(message)) },
      (summary) => buildAlertMessage("https://app.example.test/", summary),
      (failure) => failures.push(failure),
    );
  const drain = async (appDb) => {
    while (await deliver(appDb));
  };
  return { sent, failures, deliver, drain };
}

const rowsOf = (organizationId) =>
  db.alertEmail.findMany({ where: { organizationId } });
const clear = () => db.alertEmail.deleteMany({});

/** One asset of each kind of alert, so every section is read from the rows. */
async function everyKind(o) {
  const due = await o.asset();
  await db.maintenancePlan.create({
    data: {
      ...o.owned,
      name: `Plan ${o.id.slice(0, 8)}`,
      assetId: due.id,
      intervalMonths: 6,
      firstDate: date(20),
    },
  });
  const lent = await o.asset();
  const person = await db.person.create({
    data: {
      ...o.owned,
      name: "Persona Secreta",
      nameKey: randomUUID(),
      rut: "11111111-1",
    },
  });
  const movement = await db.movement.create({
    data: {
      ...o.owned,
      operationId: randomUUID(),
      kind: "ASIGNACION",
      assetId: lent.id,
      personId: person.id,
      dueOn: date(-1),
      actorAccountId: randomUUID(),
    },
  });
  await db.assignment.create({
    data: {
      ...o.owned,
      assetId: lent.id,
      personId: person.id,
      openedById: movement.id,
      dueOn: date(-1),
    },
  });
  const broken = await o.asset();
  const order = await db.workOrder.create({
    data: {
      ...o.owned,
      assetId: broken.id,
      kind: "CORRECTIVA",
      reason: "torn",
    },
  });
  await db.inspection.create({
    data: {
      ...o.owned,
      operationId: randomUUID(),
      assetId: broken.id,
      inspectorAccountId: randomUUID(),
      inspectorRole: "Operador",
      outcome: "REPROBADA",
      results: [{ label: "seam", critical: true, passed: false }],
      correctiveOrderId: order.id,
      inspectedAt: new Date(`${day(-1)}T15:00:00Z`),
    },
  });
  // Resolved before the run could see it (S8): still told.
  const mended = await o.asset();
  const closed = await db.workOrder.create({
    data: {
      ...o.owned,
      assetId: mended.id,
      kind: "CORRECTIVA",
      reason: "torn",
      status: "REALIZADA",
      doneOn: date(-1),
      closedAt: new Date(`${day(-1)}T18:00:00Z`),
      closedByAccountId: randomUUID(),
    },
  });
  await db.inspection.create({
    data: {
      ...o.owned,
      operationId: randomUUID(),
      assetId: mended.id,
      inspectorAccountId: randomUUID(),
      inspectorRole: "Operador",
      outcome: "REPROBADA",
      results: [{ label: "seam", critical: true, passed: false }],
      correctiveOrderId: closed.id,
      inspectedAt: new Date(`${day(-1)}T15:00:00Z`),
    },
  });
  const expired = await o.expired();
  return [due, lent, broken, mended, expired].map(({ code }) => code);
}

async function oneOrganizationPerEmail(appDb) {
  await clear();
  const a = await organization();
  const b = await organization();
  const shared = await account();
  await a.member("EncargadoMaterial", shared);
  await b.member("Administrador", shared);
  const otherB = await b.member("Administrador");
  const codesA = await everyKind(a);
  const codesB = await everyKind(b);
  for (const o of [a, b]) await raiseAlerts(appDb, o.id, TODAY);

  const post = outbox();
  await post.drain(appDb);
  assert.deepEqual(
    post.sent.map(({ to }) => to).sort(),
    [shared.email, shared.email, otherB.email].sort(),
  );
  for (const message of post.sent) {
    const own = message.subject.includes(a.name) ? a : b;
    const [mine, theirs] = own === a ? [codesA, codesB] : [codesB, codesA];
    assert.equal(
      message.subject,
      `5 avisos nuevos en ${own.name} - FireGuard360`,
    );
    for (const code of mine) assert.ok(message.text.includes(code), code);
    for (const code of theirs) assert.ok(!message.text.includes(code), code);
    assert.ok(message.text.includes(`«Plan ${own.id.slice(0, 8)}»`));
    assert.match(message.text, /falló la inspección del 9 de marzo de 2032/);
    assert.match(message.text, /debía devolverse el 9 de marzo de 2032/);
    assert.ok(!message.text.includes("Persona Secreta"));
    assert.ok(!message.text.includes("11111111-1"));
  }
  // The account of both organizations gets one email of each, not a merged one.
  const both = post.sent.filter(({ to }) => to === shared.email);
  assert.deepEqual(both.map(({ subject }) => subject.includes(a.name)).sort(), [
    false,
    true,
  ]);
}

async function onlyWhatIsNew(appDb) {
  await clear();
  const o = await organization();
  await o.member("EncargadoMaterial");
  const first = await o.expired();
  await raiseAlerts(appDb, o.id, TODAY);
  const post = outbox();
  await post.drain(appDb);
  assert.equal(post.sent.length, 1);

  // The next day adds nothing: no email.
  assert.equal(await raiseAlerts(appDb, o.id, day(1)), 0);
  assert.equal((await rowsOf(o.id)).length, 1);
  await post.drain(appDb);
  assert.equal(post.sent.length, 1);

  // The day after, one new asset: the email names it and not the old one.
  const second = await o.expired();
  assert.equal(await raiseAlerts(appDb, o.id, day(2)), 1);
  await post.drain(appDb);
  assert.equal(post.sent.length, 2);
  assert.match(post.sent[1].subject, /^1 aviso nuevo /);
  assert.ok(post.sent[1].text.includes(second.code));
  assert.ok(!post.sent[1].text.includes(first.code));
}

async function recipientsAreFixed(appDb) {
  await clear();
  const o = await organization();
  const administrator = await o.member("Administrador");
  const demoted = await o.member("EncargadoMaterial");
  const removed = await o.member("EncargadoMaterial");
  const promoted = await o.member("Consulta");
  await o.expired();
  await raiseAlerts(appDb, o.id, TODAY);
  const by = { organizationId: o.id };
  await changeMemberRole(appDb, {
    ...by,
    memberId: demoted.id,
    role: "Consulta",
    changedByAccountId: administrator.accountId,
  });
  await changeMemberRole(appDb, {
    ...by,
    memberId: promoted.id,
    role: "EncargadoMaterial",
    changedByAccountId: administrator.accountId,
  });
  await removeMember(appDb, {
    ...by,
    memberId: removed.id,
    removedByAccountId: administrator.accountId,
  });
  const post = outbox();
  await post.drain(appDb);
  assert.deepEqual(
    post.sent.map(({ to }) => to),
    [demoted.email],
  );
}

/** A send that is slow or interrupted, and the waits after failures. */
async function claims(appDb) {
  await clear();
  const o = await organization();
  await o.member("EncargadoMaterial");
  await o.expired();
  await raiseAlerts(appDb, o.id, TODAY);
  const [{ id }] = await rowsOf(o.id);
  const row = () => db.alertEmail.findUniqueOrThrow({ where: { id } });
  const age = () =>
    db.alertEmail.update({
      where: { id },
      data: { claimedAt: new Date(Date.now() - 6 * 60_000) },
    });
  const post = outbox();

  /** Start a send that stays in flight until the test settles it. */
  const inFlight = async () => {
    let settle;
    let over = false;
    const done = post
      .deliver(
        appDb,
        () => new Promise((resolve, reject) => (settle = { resolve, reject })),
      )
      .finally(() => (over = true));
    while (!settle) {
      assert.ok(!over, "no email was taken");
      await delay(10);
    }
    return { ...settle, done };
  };

  const slow = await inFlight();
  // In flight: not taken again.
  assert.equal(await post.deliver(appDb), false);

  // Interrupted for five minutes: taken again.
  await age();
  const retry = await inFlight();
  const claimed = (await row()).claimedAt;

  // The slow one failing late does not release the newer claim.
  slow.reject(new Error("late"));
  await slow.done;
  const after = await row();
  assert.deepEqual(after.claimedAt, claimed);
  assert.equal(after.attempts, 0);
  retry.resolve();
  await retry.done;
  assert.ok((await row()).sentAt);

  // One minute after the first failure, two after the second.
  await db.alertEmail.update({
    where: { id },
    data: { sentAt: null, attempts: 0, nextAttemptAt: new Date(0) },
  });
  const refuse = async () => {
    throw Object.assign(new Error("secret@example.test"), { code: "X" });
  };
  for (const minutes of [1, 2]) {
    const before = Date.now();
    assert.equal(await post.deliver(appDb, refuse), true);
    const failed = await row();
    const wait = failed.nextAttemptAt.getTime() - before;
    assert.ok(
      wait > minutes * 60_000 - 5000 && wait < minutes * 60_000 + 5000,
      `waited ${wait} ms instead of ${minutes} min`,
    );
    await db.alertEmail.update({
      where: { id },
      data: { nextAttemptAt: new Date(0) },
    });
  }
  // What is reported names the email, never the address or the error's text.
  for (const failure of post.failures) {
    assert.equal(failure.emailId, id);
    assert.equal(failure.reason, "sending failed");
  }
}

/** Inside one organization, the API's role reaches no other's emails. */
async function appRole(appDb) {
  await clear();
  const a = await organization();
  const b = await organization();
  await a.member("EncargadoMaterial");
  const inB = await b.member("EncargadoMaterial");
  await a.expired();
  await b.expired();
  for (const o of [a, b]) await raiseAlerts(appDb, o.id, TODAY);
  const entered = (statement) =>
    appDb.$transaction(async (tx) => {
      await enterOrganization(tx, a.id);
      return tx.$queryRawUnsafe(statement);
    });
  const seen = await entered(`SELECT "organizationId" FROM "AlertEmail"`);
  assert.deepEqual(
    seen.map(({ organizationId }) => organizationId),
    [a.id],
  );
  const insert = (organizationId, userId) =>
    entered(
      `INSERT INTO "AlertEmail" ("id", "organizationId", "userId", "day")
       VALUES ('${randomUUID()}', '${organizationId}', '${userId}', '${TODAY}')
       RETURNING "id"`,
    );
  await assert.rejects(insert(b.id, inB.id), /row-level security/);
  await assert.rejects(insert(a.id, inB.id), /foreign key/);
  for (const column of ["organizationId", "userId", "day", "createdAt", "id"])
    await assert.rejects(
      entered(`UPDATE "AlertEmail" SET "${column}" = "${column}" RETURNING 1`),
      /permission denied/,
      column,
    );
  await assert.rejects(
    entered(`DELETE FROM "AlertEmail" RETURNING 1`),
    /permission denied/,
  );
  await assert.rejects(entered(`TRUNCATE "AlertEmail"`), /permission denied/);
  // A transaction scoped to one organization marks nothing of another.
  const [other] = await rowsOf(b.id);
  const marked = await inOrganization(appDb, a.id, (tx) =>
    tx.alertEmail.updateMany({
      where: { id: other.id },
      data: { sentAt: new Date() },
    }),
  );
  assert.equal(marked.count, 0);
}

function smtpEnvironment(port) {
  Object.assign(process.env, {
    APP_PUBLIC_URL: "https://app.example.test/",
    TRUSTED_PROXIES: "127.0.0.1",
    SMTP_HOST: "127.0.0.1",
    SMTP_PORT: String(port),
    SMTP_SECURE: "true",
    SMTP_USER: "mailer",
    SMTP_PASSWORD,
    SMTP_FROM: "no-reply@example.test",
  });
}

/** Without SMTP settings the server starts, keeps the alerts and sends nothing. */
async function withoutSmtp() {
  await clear();
  const o = await organization();
  await o.member("EncargadoMaterial");
  await o.expired();
  smtpEnvironment(1);
  delete process.env.SMTP_HOST;
  const app = await createApp({ scheduledJobs: true });
  await app.listen(0, "127.0.0.1");
  try {
    const end = Date.now() + 60_000;
    while ((await rowsOf(o.id)).length === 0) {
      assert.ok(Date.now() < end, "the run never queued the summary");
      await delay(100);
    }
    await delay(500);
    const [row] = await rowsOf(o.id);
    assert.deepEqual(
      [row.attempts, row.claimedAt, row.sentAt],
      [0, null, null],
    );
  } finally {
    await app.close();
  }
}

/** SMTP alone loads nothing: without a usable public URL the server starts. */
async function withoutPublicUrl() {
  await clear();
  for (const url of [undefined, "http://not-secure.example.test/"]) {
    smtpEnvironment(1);
    if (url) process.env.APP_PUBLIC_URL = url;
    else delete process.env.APP_PUBLIC_URL;
    const app = await createApp({ scheduledJobs: true });
    await app.listen(0, "127.0.0.1");
    try {
      const { port } = app.getHttpServer().address();
      const health = await globalThis.fetch(
        `http://127.0.0.1:${port}/api/v1/salud`,
      );
      assert.equal(health.status, 200);
    } finally {
      await app.close();
    }
  }
}

/** Closing while a send is in progress waits for it and records it. */
async function stopDuringASend(appDb) {
  await clear();
  const smtp = await startSmtpServer(SMTP_PASSWORD);
  const o = await organization();
  const manager = await o.member("EncargadoMaterial");
  await o.expired();
  smtp.state.slow.add(manager.email);
  // Queued before the server starts, so that its sender finds it at once.
  await raiseAlerts(appDb, o.id, TODAY);
  smtpEnvironment(smtp.port);
  const app = await createApp({ scheduledJobs: true });
  await app.listen(0, "127.0.0.1");
  let closed = false;
  try {
    const end = Date.now() + 60_000;
    while (smtp.state.data === 0) {
      assert.ok(Date.now() < end, "the send never started");
      await delay(20);
    }
    assert.equal((await rowsOf(o.id))[0].sentAt, null);
    await app.close();
    closed = true;
    const [row] = await rowsOf(o.id);
    assert.ok(row.sentAt, "closed before the send was recorded");
    // Only this recipient's: the job may still be queueing other organizations.
    assert.equal(
      smtp.state.mails.filter((mail) => mail.to.includes(manager.email)).length,
      1,
    );
  } finally {
    if (!closed) await app.close();
    smtp.server.close();
  }
}

(async () => {
  const appDb = createDatabaseClient(process.env.APP_DATABASE_URL);
  clock.systemClock = () => new Date(`${TODAY}T15:00:00Z`);
  const only = process.env.ONLY?.split(",");
  try {
    for (const check of [
      oneOrganizationPerEmail,
      onlyWhatIsNew,
      recipientsAreFixed,
      claims,
      appRole,
      withoutSmtp,
      withoutPublicUrl,
      stopDuringASend,
    ]) {
      if (only && !only.includes(check.name)) continue;
      await check(appDb);
      console.log(`ok ${check.name}`);
    }
    console.log("PASS alerts email boundaries");
    process.exitCode = 0;
  } finally {
    // The server's run covers every organization of the shared database.
    await db.alertEmail.deleteMany({});
    await db.alert.deleteMany({});
    await db.alertRun.deleteMany({});
    await appDb.$disconnect();
    await db.$disconnect();
  }
})().catch((error) => {
  console.error(error);
});
