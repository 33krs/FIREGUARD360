const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { setTimeout } = require("node:timers");
const path = require("node:path");
const root = process.env.RUNTIME_DIR;
const { createDatabaseClient } = require(path.join(root, "common/database.js"));
const { hashPassword } = require(
  path.join(root, "modules/identidad/infraestructura/password.js"),
);
const { login } = require(
  path.join(root, "modules/identidad/aplicacion/login-service.js"),
);
const { digestSessionToken } = require(
  path.join(root, "modules/identidad/dominio/session-token.js"),
);
const db = createDatabaseClient(process.env.DATABASE_URL);
(async () => {
  const email = `${randomUUID()}@example.test`;
  const oldHash = await hashPassword("old-password-value");
  const newHash = await hashPassword("new-password-value");
  const account = await db.account.create({
    data: { emailCanonical: email, passwordHash: oldHash },
  });
  assert.equal(await login(db, email, "incorrect"), null);
  assert.equal(await login(db, `missing-${email}`, "incorrect"), null);
  assert.equal(await db.session.count({ where: { accountId: account.id } }), 0);
  const token = await login(
    db,
    ` ${email.toUpperCase()} `,
    "old-password-value",
  );
  assert.ok(token);
  assert.ok(
    await db.session.findUnique({
      where: { tokenHash: digestSessionToken(token) },
    }),
  );
  let unlock, locked;
  const ready = new Promise((resolve) => {
    locked = resolve;
  });
  const gate = new Promise((resolve) => {
    unlock = resolve;
  });
  const holder = db.$transaction(async (tx) => {
    await tx.account.update({
      where: { id: account.id },
      data: { passwordHash: newHash },
    });
    locked();
    await gate;
  });
  await ready;
  let settled = false;
  const pending = login(db, email, "old-password-value").then((value) => {
    settled = true;
    return value;
  });
  await new Promise((resolve) => setTimeout(resolve, 200));
  assert.equal(settled, false);
  unlock();
  await holder;
  assert.equal(await pending, null);
  assert.equal(await db.session.count({ where: { accountId: account.id } }), 1);
  const parallelEmail = `${randomUUID()}@example.test`;
  const parallelAccount = await db.account.create({
    data: { emailCanonical: parallelEmail, passwordHash: oldHash },
  });
  const failures = await Promise.all(
    Array.from({ length: 6 }, () => login(db, parallelEmail, "wrong-password")),
  );
  assert.equal(failures.filter((value) => value === null).length, 5);
  assert.equal(failures.filter((value) => value === "rate_limited").length, 1);
  assert.equal(
    await login(db, parallelEmail, "old-password-value"),
    "rate_limited",
  );
  assert.equal(
    await db.session.count({ where: { accountId: parallelAccount.id } }),
    0,
  );
  await db.$executeRaw`UPDATE "LoginAttempt" SET "blockedUntil" = now() - interval '1 second' WHERE "identityHash" = ${require("node:crypto").createHash("sha256").update(parallelEmail).digest("hex")}`;
  assert.match(
    await login(db, parallelEmail, "old-password-value"),
    /^[A-Za-z0-9_-]{40,}$/,
  );
  const afterSuccess = await Promise.all(
    Array.from({ length: 4 }, () => login(db, parallelEmail, "wrong-password")),
  );
  assert.ok(afterSuccess.every((value) => value === null));
  assert.match(
    await login(db, parallelEmail, "old-password-value"),
    /^[A-Za-z0-9_-]{40,}$/,
  );
  await db.$executeRawUnsafe(
    `CREATE FUNCTION reject_login_session() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'forced session failure'; END; $$`,
  );
  await db.$executeRawUnsafe(
    `CREATE TRIGGER reject_login_session BEFORE INSERT ON "Session" FOR EACH ROW EXECUTE FUNCTION reject_login_session()`,
  );
  try {
    await assert.rejects(login(db, email, "new-password-value"));
    assert.equal(
      await db.session.count({ where: { accountId: account.id } }),
      1,
    );
  } finally {
    await db.$executeRawUnsafe(
      `DROP TRIGGER reject_login_session ON "Session"`,
    );
    await db.$executeRawUnsafe(`DROP FUNCTION reject_login_session()`);
  }
})()
  .catch((error) => {
    require("node:console").error(error);
    process.exitCode = 1;
  })
  .finally(() => db.$disconnect());
