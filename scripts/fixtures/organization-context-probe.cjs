if (process.env.FIREGUARD_TEST_ISOLATED !== "1") {
  throw new Error("An explicitly isolated test database is required");
}
// Fail unless the last line is reached: an event loop that empties early would
// otherwise exit as a success.
process.exitCode = 1;
const console = require("node:console");
const assert = require("node:assert/strict");
const { randomBytes, randomUUID } = require("node:crypto");
const path = require("node:path");
const { URL } = require("node:url");
const root = process.env.RUNTIME_DIR;
const { createApp } = require(path.join(root, "app.js"));
const { createDatabaseClient } = require(path.join(root, "database.js"));
const { createOutboxCipher } = require(path.join(root, "outbox-encryption.js"));
const { createSession } = require(path.join(root, "session-service.js"));
const { hashPassword } = require(path.join(root, "password.js"));
const { inOrganization } = require(path.join(root, "organization-scope.js"));
const { listMembers } = require(path.join(root, "members.js"));
const { listPendingInvitations } = require(
  path.join(root, "pending-invitations.js"),
);

const ORIGIN = "https://app.example.test";
const KEY = randomBytes(32).toString("base64");
const PASSWORD = "a long enough password";
const ROLE = "fg_context_probe";
const CONTEXT = `NULLIF(current_setting('app.organization_id', true), '')::uuid`;
// The tables with an organization's data, and the column that says whose.
const TABLES = {
  Organization: "id",
  User: "organizationId",
  Asset: "organizationId",
  Invitation: "organizationId",
  AuditEvent: "organizationId",
};
const newEmail = () => `${randomUUID()}@example.test`;

/** A database user that only sees the organization its transaction declared. */
async function restrict(db, password) {
  const run = (sql) => db.$executeRawUnsafe(sql);
  await run(`CREATE ROLE ${ROLE} LOGIN PASSWORD '${password}'`);
  await run(
    `GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO ${ROLE}`,
  );
  for (const [table, column] of Object.entries(TABLES)) {
    await run(`ALTER TABLE "${table}" ENABLE ROW LEVEL SECURITY`);
    await run(
      `CREATE POLICY probe_context ON "${table}" TO ${ROLE}
       USING ("${column}" = ${CONTEXT}) WITH CHECK ("${column}" = ${CONTEXT})`,
    );
  }
  // Before an organization is known only the token's lookup may read.
  await run(
    `CREATE POLICY probe_lookup ON "Invitation" FOR SELECT TO ${ROLE}
     USING (${CONTEXT} IS NULL AND current_query() ~ '^\\s*SELECT "organizationId" FROM "Invitation" WHERE "tokenHash"')`,
  );
}

async function unrestrict(db) {
  const run = (sql) => db.$executeRawUnsafe(sql);
  for (const table of Object.keys(TABLES)) {
    await run(`DROP POLICY IF EXISTS probe_context ON "${table}"`);
    await run(`DROP POLICY IF EXISTS probe_lookup ON "${table}"`);
    await run(`ALTER TABLE "${table}" DISABLE ROW LEVEL SECURITY`);
  }
  await run(`DROP OWNED BY ${ROLE}`);
  await run(`DROP ROLE ${ROLE}`);
}

(async () => {
  const databaseUrl = process.env.DATABASE_URL;
  // The owner sets up and checks; the application connects as the restricted one.
  const db = createDatabaseClient(databaseUrl);
  const password = randomBytes(16).toString("hex");
  let app;
  let restricted = false;
  try {
    // Earlier probes leave queued rows encrypted with their own keys.
    await db.invitationOutbox.deleteMany({});
    const organization = (
      await db.organization.create({ data: { name: "context" } })
    ).id;
    const other = (
      await db.organization.create({ data: { name: "context-other" } })
    ).id;
    const account = async (passwordHash) =>
      db.account.create({
        data: { emailCanonical: newEmail(), passwordHash },
      });
    const member = async (role, organizationId) => {
      const person = await account(null);
      const row = await db.user.create({
        data: { organizationId, accountId: person.id, role },
      });
      const token = await createSession(db, person.id);
      return { ...person, memberId: row.id, cookie: `session=${token}` };
    };
    const admin = await member("Administrador", organization);
    const helper = await member("Consulta", organization);
    const outsider = await member("Administrador", other);
    const known = await account(await hashPassword(PASSWORD));
    const signedIn = await account(null);
    const signedInCookie = `session=${await createSession(db, signedIn.id)}`;

    await restrict(db, password);
    restricted = true;
    const url = new URL(databaseUrl);
    url.username = ROLE;
    url.password = password;
    Object.assign(process.env, {
      DATABASE_URL: url.toString(),
      APP_PUBLIC_URL: `${ORIGIN}/`,
      TRUSTED_PROXIES: "127.0.0.1",
      INVITATION_OUTBOX_ENCRYPTION_KEY: KEY,
    });
    app = await createApp();
    await app.listen(0, "127.0.0.1");
    const api = `http://127.0.0.1:${app.getHttpServer().address().port}/api/v1`;
    let clients = 0;
    const call = async (method, route, status, { cookie, body } = {}) => {
      const response = await globalThis.fetch(`${api}${route}`, {
        method,
        headers: {
          "x-forwarded-for": `203.0.113.${(clients += 1)}`,
          origin: ORIGIN,
          ...(cookie && { cookie }),
          ...(body && { "content-type": "application/json" }),
        },
        body: body && JSON.stringify(body),
      });
      const answer = await response.json();
      assert.equal(
        response.status,
        status,
        `${method} ${route}: ${JSON.stringify(answer)}`,
      );
      return answer;
    };

    const base = `/organizations/${organization}`;
    const as = { cookie: admin.cookie };
    const invite = (email, status = 202) =>
      call("POST", `${base}/invitations`, status, {
        ...as,
        body: { email, role: "Consulta" },
      });
    const tokenFor = async (email) => {
      const row = await db.invitation.findFirstOrThrow({
        where: { organizationId: organization, emailCanonical: email },
        include: { outbox: true },
      });
      return createOutboxCipher(KEY).decrypt(row.outbox.encryptedToken, row.id);
    };

    assert.equal(
      (await call("GET", `${base}/members`, 200, as)).members.length,
      2,
    );
    await call("GET", `/organizations/${other}/members`, 404, as);
    await call("PATCH", `${base}/members/${outsider.memberId}`, 404, {
      ...as,
      body: { role: "Consulta" },
    });
    await call("PATCH", `${base}/members/${helper.memberId}`, 200, {
      ...as,
      body: { role: "Operador" },
    });

    const newcomer = newEmail();
    for (const email of [
      newcomer,
      known.emailCanonical,
      signedIn.emailCanonical,
    ])
      await invite(email);
    await invite(newcomer, 409);
    await invite(helper.emailCanonical, 409);
    const spare = newEmail();
    await invite(spare);
    const { invitations } = await call("GET", `${base}/invitations`, 200, as);
    assert.equal(invitations.length, 4);
    await call(
      "DELETE",
      `${base}/invitations/${invitations.find((row) => row.email === spare).id}`,
      200,
      as,
    );

    await call("POST", "/invitations/accept-new", 200, {
      body: { token: await tokenFor(newcomer), password: PASSWORD },
    });
    await call("POST", "/invitations/accept-existing", 200, {
      body: {
        token: await tokenFor(known.emailCanonical),
        password: PASSWORD,
      },
    });
    await call("POST", "/invitations/accept", 200, {
      cookie: signedInCookie,
      body: { token: await tokenFor(signedIn.emailCanonical) },
    });
    await call("POST", "/invitations/accept-new", 400, {
      body: {
        token: randomBytes(32).toString("base64url"),
        password: PASSWORD,
      },
    });
    await call("DELETE", `${base}/members/${helper.memberId}`, 200, as);
    assert.equal(
      (await call("GET", `${base}/members`, 200, as)).members.length,
      4,
    );
    assert.equal(
      (await call("GET", `${base}/invitations`, 200, as)).invitations.length,
      0,
    );
    // These reads were plain queries: they still wait for a locked table or a
    // busy pool, past Prisma's 2 s to start and 5 s to finish a transaction.
    let locked;
    const taken = new Promise((resolve) => (locked = resolve));
    const lock = db.$transaction(
      async (tx) => {
        await tx.$executeRawUnsafe(
          'LOCK TABLE "User", "Invitation" IN ACCESS EXCLUSIVE MODE',
        );
        locked();
        await tx.$queryRaw`SELECT pg_sleep(6)::text`;
      },
      { timeout: 20_000 },
    );
    await Promise.race([taken, lock]);
    await Promise.all([
      lock,
      listMembers(db, organization),
      listPendingInvitations(db, organization),
      call("GET", `${base}/members`, 200, as),
    ]);
    // Every connection of the pool is taken.
    const busy = Promise.all(
      Array.from({ length: 10 }, () => db.$queryRaw`SELECT pg_sleep(3)::text`),
    );
    await new Promise((resolve) => globalThis.setTimeout(resolve, 500));
    await Promise.all([
      busy,
      listMembers(db, organization),
      listPendingInvitations(db, organization),
    ]);

    const actions = await db.auditEvent.groupBy({
      by: ["action"],
      where: { organizationId: organization },
      _count: true,
      orderBy: { action: "asc" },
    });
    assert.deepEqual(
      actions.map((row) => [row.action, row._count]),
      [
        ["invitation.accepted", 3],
        ["invitation.issued", 4],
        ["invitation.revoked", 1],
        ["member.removed", 1],
        ["member.role_changed", 1],
      ],
    );
    await app.close();
    app = undefined;
    await unrestrict(db);
    restricted = false;

    // As the owner, so that only the extension limits what follows.
    await inOrganization(db, organization, async (tx) => {
      const [{ setting }] = await tx.$queryRaw`
        SELECT current_setting('app.organization_id') AS setting
      `;
      assert.equal(setting, organization);
      for (const rows of [
        await tx.user.findMany(),
        await tx.invitation.findMany(),
        await tx.auditEvent.findMany(),
      ]) {
        assert.ok(rows.length > 0);
        assert.ok(rows.every((row) => row.organizationId === organization));
      }
      // Models that belong to no organization are not filtered.
      assert.ok(await tx.account.findUnique({ where: { id: outsider.id } }));
    });
    const scoped = (work) => inOrganization(db, organization, work);
    const outside = /organization scope/;
    await assert.rejects(
      scoped((tx) => tx.user.findMany({ include: { account: true } })),
      outside,
    );
    await assert.rejects(
      scoped((tx) =>
        tx.auditEvent.create({
          data: {
            organizationId: other,
            action: "x",
            entityType: "User",
            entityId: randomUUID(),
          },
        }),
      ),
      outside,
    );
    await assert.rejects(
      scoped((tx) => tx.user.delete({ where: { id: outsider.memberId } })),
      { code: "P2025" },
    );
    await assert.rejects(
      scoped(async (tx) => {
        await tx.user.delete({ where: { id: admin.memberId } });
        throw new Error("undo");
      }),
      /undo/,
    );
    assert.ok(await db.user.findUnique({ where: { id: admin.memberId } }));
    await assert.rejects(
      async () => inOrganization(db, "not-an-id", async () => {}),
      /organization/,
    );
    // Concurrent lookups in one transaction stay filtered (S2).
    await scoped(async (tx) => {
      const rows = await Promise.all(
        [admin.memberId, outsider.memberId, admin.memberId].map((id) =>
          tx.user.findUnique({ where: { id } }),
        ),
      );
      assert.deepEqual(
        rows.map((row) => row?.id ?? null),
        [admin.memberId, null, admin.memberId],
      );
    });
    // The setting ends with its transaction, committed or not, on every
    // connection of the pool (S1).
    await Promise.all(
      Array.from({ length: 10 }, () => scoped((tx) => tx.user.count())),
    );
    await Promise.allSettled(
      Array.from({ length: 10 }, () =>
        scoped(async () => {
          throw new Error("undo");
        }),
      ),
    );
    const left = await Promise.all(
      Array.from(
        { length: 20 },
        () => db.$queryRaw`
          SELECT COALESCE(current_setting('app.organization_id', true), '') AS setting
          FROM (SELECT pg_sleep(0.05)) AS held
        `,
      ),
    );
    assert.deepEqual([...new Set(left.map(([row]) => row.setting))], [""]);
    console.log("PASS organization context");
    process.exitCode = 0;
  } finally {
    await app?.close();
    if (restricted) await unrestrict(db);
    await db.$disconnect();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
