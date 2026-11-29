if (process.env.FIREGUARD_TEST_ISOLATED !== "1") {
  throw new Error("An explicitly isolated test database is required");
}
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const path = require("node:path");
const root = process.env.RUNTIME_DIR;
const { createDatabaseClient } = require(path.join(root, "common/database.js"));
const { acceptInvitation, InvitationRejected } = require(
  path.join(root, "modules/organizaciones/aplicacion/invitation-acceptance.js"),
);
const { issueInvitationToken } = require(
  path.join(root, "modules/organizaciones/dominio/invitation-token.js"),
);
const { createSession, authenticateSession } = require(
  path.join(root, "modules/identidad/aplicacion/session-service.js"),
);

const MINUTE = 60_000;
const near = (date) =>
  assert.ok(
    Math.abs(date.getTime() - Date.now()) < MINUTE,
    `${date.toISOString()} is not the current time`,
  );

/** Everything that compares or records a time. */
async function check(db, appDb) {
  const organization = await db.organization.create({
    data: { name: "time zone" },
  });
  const email = `${randomUUID()}@example.test`;
  const account = await db.account.create({ data: { emailCanonical: email } });
  const invite = async (expiresInMinutes) => {
    const { token, tokenHash } = issueInvitationToken(new Date());
    await db.invitation.create({
      data: {
        organizationId: organization.id,
        emailCanonical: email,
        role: "Consulta",
        tokenHash,
        expiresAt: new Date(Date.now() + expiresInMinutes * MINUTE),
      },
    });
    return token;
  };
  // Expired a minute ago is rejected; valid for another hour is accepted.
  await assert.rejects(
    acceptInvitation(appDb, await invite(-1), account.id),
    InvitationRejected,
  );
  await acceptInvitation(appDb, await invite(60), account.id);

  const record = await db.auditEvent.findFirstOrThrow({
    where: { organizationId: organization.id },
  });
  near(record.createdAt);
  near(new Date(record.after.consumedAt));
  const [{ now }] = await db.$queryRaw`SELECT clock_timestamp() AS now`;
  near(now);

  const token = await createSession(db, account.id);
  assert.equal(await authenticateSession(db, token), account.id);
}

/** Connection settings from the environment still apply, except the time zone. */
async function checkEnvironmentOptions() {
  const previous = process.env.PGOPTIONS;
  process.env.PGOPTIONS = "-c statement_timeout=1234 -c TimeZone=Asia/Tokyo";
  const db = createDatabaseClient(process.env.DATABASE_URL);
  try {
    const [settings] = await db.$queryRaw`
      SELECT current_setting('statement_timeout') AS timeout,
             current_setting('TimeZone') AS zone
    `;
    assert.deepEqual(settings, { timeout: "1234ms", zone: "UTC" });
  } finally {
    await db.$disconnect();
    if (previous === undefined) delete process.env.PGOPTIONS;
    else process.env.PGOPTIONS = previous;
  }
}

(async () => {
  await checkEnvironmentOptions();
  const admin = createDatabaseClient(process.env.DATABASE_URL);
  const [{ name }] = await admin.$queryRaw`SELECT current_database() AS name`;
  try {
    // A server may default to any time zone, behind or ahead of UTC.
    for (const zone of ["Etc/GMT+12", "Etc/GMT-14"]) {
      await admin.$executeRawUnsafe(
        `ALTER DATABASE "${name}" SET timezone TO '${zone}'`,
      );
      // A new client opens new connections, which take the new default.
      const db = createDatabaseClient(process.env.DATABASE_URL);
      // The API's user, which row-level security restricts.
      const appDb = createDatabaseClient(process.env.APP_DATABASE_URL);
      try {
        await check(db, appDb);
      } finally {
        await db.$disconnect();
        await appDb.$disconnect();
      }
    }
  } finally {
    await admin.$executeRawUnsafe(`ALTER DATABASE "${name}" RESET timezone`);
    await admin.$disconnect();
  }
})().catch((error) => {
  require("node:console").error(error);
  process.exitCode = 1;
});
