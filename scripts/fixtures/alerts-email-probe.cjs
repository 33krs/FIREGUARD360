if (process.env.FIREGUARD_TEST_ISOLATED !== "1") {
  throw new Error("An explicitly isolated test database is required");
}
// Fail unless the last line is reached: an event loop that empties early would
// otherwise exit as a success.
process.exitCode = 1;
// The summary email of the alerts (S4, S6.5, S9; I-09): who gets it, once per
// recipient and day even with several senders, retried when it fails, given up
// after two days, and sent by the real server.
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const path = require("node:path");
const console = require("node:console");
const { setTimeout: delay } = require("node:timers/promises");
const root = process.env.RUNTIME_DIR;
const load = (file) => require(path.join(root, file));
const { createDatabaseClient } = load("common/database.js");
const { inOrganization } = load("common/organization-scope.js");
const { raiseAlerts } = load("modules/alertas/aplicacion/raise.js");
const { deliverAlertEmail } = load("modules/alertas/aplicacion/delivery.js");
const { buildAlertMessage } = load("modules/alertas/aplicacion/message.js");
const clock = load("common/clock.js");
const { createApp } = load("app.js");
const { readMail, startSmtpServer } = require("./smtp-test-server.cjs");

const TODAY = "2031-03-10";
const YESTERDAY = new Date("2031-03-09T00:00:00Z");
const PUBLIC_URL = "https://app.example.test/";
const SMTP_PASSWORD = "do-not-log-password";

const db = createDatabaseClient(process.env.DATABASE_URL);

async function organization() {
  const name = `alerts ${randomUUID()}`;
  const { id } = await db.organization.create({ data: { name } });
  const owned = { organizationId: id };
  const category = await db.category.create({
    data: { ...owned, group: "EppEra", name: "C", nameKey: randomUUID() },
  });
  const place = await db.place.create({
    data: { ...owned, name: "P", nameKey: randomUUID() },
  });
  /** An asset that expired yesterday, so the run has something to say. */
  const expired = async () => {
    const code = randomUUID().slice(0, 12);
    await db.asset.create({
      data: {
        ...owned,
        code,
        codeKey: randomUUID(),
        name: "Casco",
        categoryId: category.id,
        placeId: place.id,
        state: "OPERATIVO",
        qrToken: randomUUID(),
        expiryDate: YESTERDAY,
      },
    });
    return code;
  };
  const member = async (role, { account = true } = {}) => {
    const email = `${randomUUID()}@example.test`;
    const accountId = account
      ? (await db.account.create({ data: { emailCanonical: email } })).id
      : null;
    const user = await db.user.create({
      data: { ...owned, accountId, role },
    });
    return { id: user.id, email };
  };
  return { id, name, expired, member };
}

const queued = (organizationId) =>
  db.alertEmail.findMany({ where: { organizationId } });
const recipientsOf = async (organizationId) =>
  (await queued(organizationId)).map(({ userId }) => userId).sort();
const ids = (members) => members.map(({ id }) => id).sort();

/** A sender that keeps what it was given, refusing some addresses. */
function outbox() {
  const sent = [];
  const refused = new Set();
  const failures = [];
  const deliver = (appDb) =>
    deliverAlertEmail(
      appDb,
      {
        send: async (message) => {
          await delay(5);
          if (refused.has(message.to))
            throw Object.assign(new Error("no"), { reason: "refused" });
          sent.push(message);
        },
      },
      (summary) => buildAlertMessage(PUBLIC_URL, summary),
      (failure) => failures.push(failure),
    );
  const drain = async (appDb) => {
    while (await deliver(appDb));
  };
  return { sent, refused, failures, deliver, drain };
}

async function recipients(appDb) {
  const a = await organization();
  const managers = [
    await a.member("EncargadoMaterial"),
    await a.member("EncargadoMaterial"),
  ];
  await a.member("EncargadoMaterial", { account: false });
  await a.member("Administrador");
  const code = await a.expired();

  // No manager with an account: every administrator.
  const b = await organization();
  const admins = [
    await b.member("Administrador"),
    await b.member("Administrador"),
  ];
  await b.member("EncargadoMaterial", { account: false });
  await b.member("Consulta");
  await b.expired();

  // Nothing new: no email.
  const quiet = await organization();
  await quiet.member("EncargadoMaterial");

  for (const { id } of [a, b, quiet]) await raiseAlerts(appDb, id, TODAY);
  await raiseAlerts(appDb, a.id, TODAY);
  assert.deepEqual(await recipientsOf(a.id), ids(managers));
  assert.deepEqual(await recipientsOf(b.id), ids(admins));
  assert.deepEqual(await recipientsOf(quiet.id), []);

  const post = outbox();
  await post.drain(appDb);
  assert.deepEqual(
    post.sent.map(({ to }) => to).sort(),
    [...managers, ...admins].map(({ email }) => email).sort(),
  );
  const mine = post.sent.find(({ to }) => to === managers[0].email);
  assert.equal(mine.subject, `1 aviso nuevo en ${a.name} - FireGuard360`);
  assert.ok(mine.text.includes(`- ${code} Casco: venció el 9 de marzo`));
  assert.ok((await queued(a.id)).every(({ sentAt }) => sentAt));
}

async function failuresAreRetried(appDb) {
  const o = await organization();
  const manager = await o.member("EncargadoMaterial");
  await o.expired();
  await raiseAlerts(appDb, o.id, TODAY);
  const [{ id }] = await queued(o.id);
  const row = () => db.alertEmail.findUniqueOrThrow({ where: { id } });

  const post = outbox();
  post.refused.add(manager.email);
  assert.equal(await post.deliver(appDb), true);
  assert.deepEqual(post.failures, [{ emailId: id, reason: "refused" }]);
  const failed = await row();
  assert.deepEqual(
    [failed.attempts, failed.sentAt, failed.claimedAt],
    [1, null, null],
  );
  assert.ok(failed.nextAttemptAt > new Date());
  assert.equal(await post.deliver(appDb), false);

  post.refused.clear();
  await db.alertEmail.update({
    where: { id },
    data: { nextAttemptAt: new Date(0) },
  });
  assert.equal(await post.deliver(appDb), true);
  assert.equal(post.sent.length, 1);
  const done = await row();
  assert.equal(done.attempts, 2);
  assert.ok(done.sentAt);
}

/** Two days after it was queued, a summary is no longer news. */
async function oldOnesAreLeft(appDb) {
  const o = await organization();
  await o.member("EncargadoMaterial");
  await o.expired();
  await raiseAlerts(appDb, o.id, TODAY);
  await db.alertEmail.updateMany({
    where: { organizationId: o.id },
    data: { createdAt: new Date(Date.now() - 49 * 3_600_000) },
  });
  const post = outbox();
  assert.equal(await post.deliver(appDb), false);
  assert.equal(post.sent.length, 0);
}

async function removedMembersGetNothing(appDb) {
  const o = await organization();
  const manager = await o.member("EncargadoMaterial");
  await o.expired();
  await raiseAlerts(appDb, o.id, TODAY);
  assert.equal((await queued(o.id)).length, 1);
  await inOrganization(appDb, o.id, (tx) =>
    tx.user.delete({ where: { id: manager.id } }),
  );
  assert.deepEqual(await queued(o.id), []);
}

/** Several senders send each email once, whatever isolation is the default. */
async function concurrently(appDb) {
  const o = await organization();
  const managers = [];
  for (let index = 0; index < 20; index += 1)
    managers.push(await o.member("EncargadoMaterial"));
  await o.expired();
  await raiseAlerts(appDb, o.id, TODAY);

  const [{ name }] = await db.$queryRaw`SELECT current_database() AS name`;
  await db.$executeRawUnsafe(
    `ALTER DATABASE "${name}" SET default_transaction_isolation = 'repeatable read'`,
  );
  // New connections take the new default.
  const fresh = createDatabaseClient(process.env.APP_DATABASE_URL);
  const post = outbox();
  try {
    const senders = await Promise.allSettled(
      Array.from({ length: 8 }, () => post.drain(fresh)),
    );
    assert.deepEqual(
      senders.flatMap(({ reason }) => (reason ? [String(reason)] : [])),
      [],
    );
  } finally {
    await fresh.$disconnect();
    await db.$executeRawUnsafe(
      `ALTER DATABASE "${name}" RESET default_transaction_isolation`,
    );
  }
  assert.deepEqual(
    post.sent.map(({ to }) => to).sort(),
    managers.map(({ email }) => email).sort(),
  );
}

/** The API's role reaches no queued email without an organization. */
async function isolated(appDb) {
  const [{ count }] = await appDb.$queryRawUnsafe(
    `SELECT count(*)::int AS count FROM "AlertEmail"`,
  );
  assert.equal(count, 0);
  await assert.rejects(
    appDb.$executeRawUnsafe(`DELETE FROM "AlertEmail"`),
    /permission denied/,
  );
  await assert.rejects(
    appDb.$executeRawUnsafe(`UPDATE "AlertEmail" SET "userId" = "userId"`),
    /permission denied/,
  );
}

/** The server raises the alerts of the day and mails them over SMTP. */
async function server() {
  await db.alertEmail.deleteMany({});
  const o = await organization();
  const manager = await o.member("EncargadoMaterial");
  await o.expired();
  const smtp = await startSmtpServer(SMTP_PASSWORD);
  clock.systemClock = () => new Date(`${TODAY}T15:00:00Z`);
  Object.assign(process.env, {
    APP_PUBLIC_URL: PUBLIC_URL,
    TRUSTED_PROXIES: "127.0.0.1",
    SMTP_HOST: "127.0.0.1",
    SMTP_PORT: String(smtp.port),
    SMTP_SECURE: "true",
    SMTP_USER: "mailer",
    SMTP_PASSWORD,
    SMTP_FROM: "no-reply@example.test",
  });
  const app = await createApp({ scheduledJobs: true });
  await app.listen(0, "127.0.0.1");
  try {
    const received = () =>
      smtp.state.mails.find((mail) => mail.to.includes(manager.email));
    const end = Date.now() + 60_000;
    while (!received()) {
      assert.ok(Date.now() < end, "the summary never arrived");
      await delay(100);
    }
    const { subject, text } = readMail(received().raw);
    assert.equal(subject, `1 aviso nuevo en ${o.name} - FireGuard360`);
    assert.ok(text.includes(PUBLIC_URL));
  } finally {
    await app.close();
    smtp.server.close();
  }
}

(async () => {
  const appDb = createDatabaseClient(process.env.APP_DATABASE_URL);
  try {
    // Earlier probes run the job over every organization of the shared database.
    await db.alertEmail.deleteMany({});
    await recipients(appDb);
    await failuresAreRetried(appDb);
    await oldOnesAreLeft(appDb);
    await removedMembersGetNothing(appDb);
    await concurrently(appDb);
    await isolated(appDb);
    await server();
    console.log("PASS alerts email");
    process.exitCode = 0;
  } finally {
    await db.alertEmail.deleteMany({});
    await db.alert.deleteMany({});
    await db.alertRun.deleteMany({});
    await appDb.$disconnect();
    await db.$disconnect();
  }
})().catch((error) => {
  console.error(error);
});
