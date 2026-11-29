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
const root = process.env.RUNTIME_DIR;
const { createApp } = require(path.join(root, "app.js"));
const { createDatabaseClient } = require(path.join(root, "common/database.js"));
const { createOutboxCipher } = require(
  path.join(
    root,
    "modules/organizaciones/infraestructura/outbox-encryption.js",
  ),
);
const { createSession } = require(
  path.join(root, "modules/identidad/aplicacion/session-service.js"),
);
const { hashPassword } = require(
  path.join(root, "modules/identidad/infraestructura/password.js"),
);
const { inOrganization } = require(
  path.join(root, "common/organization-scope.js"),
);
const { listMembers } = require(
  path.join(root, "modules/organizaciones/aplicacion/members.js"),
);
const { listPendingInvitations } = require(
  path.join(root, "modules/organizaciones/aplicacion/pending-invitations.js"),
);

const ORIGIN = "https://app.example.test";
const KEY = randomBytes(32).toString("base64");
const PASSWORD = "a long enough password";
const newEmail = () => `${randomUUID()}@example.test`;

(async () => {
  // The owner sets up and checks; the API connects as the user row-level
  // security restricts, and so does organization code called here.
  const db = createDatabaseClient(process.env.DATABASE_URL);
  const appDb = createDatabaseClient(process.env.APP_DATABASE_URL);
  let app;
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

    Object.assign(process.env, {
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
      listMembers(appDb, organization),
      listPendingInvitations(appDb, organization),
      call("GET", `${base}/members`, 200, as),
    ]);
    // Every connection of the pool is taken.
    const busy = Promise.all(
      Array.from(
        { length: 10 },
        () => appDb.$queryRaw`SELECT pg_sleep(3)::text`,
      ),
    );
    await new Promise((resolve) => globalThis.setTimeout(resolve, 500));
    await Promise.all([
      busy,
      listMembers(appDb, organization),
      listPendingInvitations(appDb, organization),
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

    // The database itself keeps organizations apart.
    assert.equal(await appDb.user.count(), 0, "no organization, no rows");
    assert.deepEqual(await appDb.$queryRaw`SELECT id FROM "Invitation"`, []);
    const raw = (work) => inOrganization(appDb, organization, work);
    assert.deepEqual(
      await raw(
        (tx) => tx.$queryRaw`SELECT DISTINCT "organizationId" FROM "User"`,
      ),
      [{ organizationId: organization }],
    );
    await assert.rejects(
      raw(
        (tx) => tx.$queryRaw`
          INSERT INTO "AuditEvent" (id, "organizationId", action, "entityType", "entityId")
          VALUES (${randomUUID()}::uuid, ${other}::uuid, 'x', 'User', ${randomUUID()}::uuid)
          RETURNING id
        `,
      ),
      /row-level security/,
    );
    // Audit records can only be added, and the trigger cannot be turned off.
    await assert.rejects(
      raw(
        (tx) =>
          tx.$queryRaw`UPDATE "AuditEvent" SET action = action RETURNING id`,
      ),
      /permission denied/,
    );
    await assert.rejects(
      appDb.$executeRawUnsafe('ALTER TABLE "AuditEvent" DISABLE TRIGGER ALL'),
      /owner/,
    );
    // A user that row-level security does not restrict is refused.
    await assert.rejects(
      inOrganization(db, organization, async () => {}),
      /row-level security/,
    );

    await inOrganization(appDb, organization, async (tx) => {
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
    const scoped = (work) => inOrganization(appDb, organization, work);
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
      async () => inOrganization(appDb, "not-an-id", async () => {}),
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
        () => appDb.$queryRaw`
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
    await db.$disconnect();
    await appDb.$disconnect();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
