if (process.env.FIREGUARD_TEST_ISOLATED !== "1") {
  throw new Error("An explicitly isolated test database is required");
}
const assert = require("node:assert/strict");
const { randomBytes, randomUUID } = require("node:crypto");
const path = require("node:path");
const { setTimeout: sleep } = require("node:timers/promises");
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

const ORIGIN = "https://app.example.test";
const KEY = randomBytes(32).toString("base64");
const PASSWORD = "a long enough password";

/** Run against the real application, with or without the outbox key. */
async function withApp(key, use) {
  process.env.APP_PUBLIC_URL = `${ORIGIN}/`;
  process.env.TRUSTED_PROXIES = "127.0.0.1";
  if (key) process.env.INVITATION_OUTBOX_ENCRYPTION_KEY = key;
  else delete process.env.INVITATION_OUTBOX_ENCRYPTION_KEY;
  const app = await createApp();
  await app.listen(0, "127.0.0.1");
  const api = `http://127.0.0.1:${app.getHttpServer().address().port}/api/v1`;
  let clients = 0;
  const call = (method, route, { cookie, origin = ORIGIN, body } = {}) =>
    globalThis.fetch(`${api}${route}`, {
      method,
      headers: {
        // Each request acts as its own client for the public rate limit.
        "x-forwarded-for": `203.0.113.${(clients += 1)}`,
        ...(origin && { origin }),
        ...(cookie && { cookie }),
        ...(body && { "content-type": "application/json" }),
      },
      body: body && JSON.stringify(body),
    });
  try {
    await use(call);
  } finally {
    await app.close();
  }
}

/** Run with one statement slowed or broken by a database trigger. */
async function withTrigger(db, { event, table, body, deferred }, run) {
  await db.$executeRawUnsafe(
    `CREATE FUNCTION injected() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN ${body} END; $$`,
  );
  const kind = deferred ? "CONSTRAINT TRIGGER" : "TRIGGER";
  const timing = deferred ? "DEFERRABLE INITIALLY DEFERRED " : "";
  await db.$executeRawUnsafe(
    `CREATE ${kind} injected ${event} ON "${table}" ${timing}FOR EACH ROW EXECUTE FUNCTION injected()`,
  );
  try {
    return await run();
  } finally {
    await db.$executeRawUnsafe(`DROP TRIGGER injected ON "${table}"`);
    await db.$executeRawUnsafe(`DROP FUNCTION injected()`);
  }
}

/** Delay every statement that changes invitations or writes the audit log. */
async function withSlowStatements(db, run) {
  await db.$executeRawUnsafe(
    `CREATE FUNCTION slow_statement() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN PERFORM pg_sleep(0.6); RETURN NULL; END; $$`,
  );
  const targets = [
    ["UPDATE", "Invitation"],
    ["INSERT", "AuditEvent"],
  ];
  for (const [event, table] of targets)
    await db.$executeRawUnsafe(
      `CREATE TRIGGER slow_statement BEFORE ${event} ON "${table}" FOR EACH STATEMENT EXECUTE FUNCTION slow_statement()`,
    );
  try {
    return await run();
  } finally {
    for (const [, table] of targets)
      await db.$executeRawUnsafe(`DROP TRIGGER slow_statement ON "${table}"`);
    await db.$executeRawUnsafe(`DROP FUNCTION slow_statement()`);
  }
}

/** Send the second request while the first one is still inside its transaction. */
const overlap = (db, table, delay, first, second) =>
  withTrigger(
    db,
    {
      event: "BEFORE INSERT",
      table,
      body: "PERFORM pg_sleep(2); RETURN NEW;",
    },
    async () => {
      const running = first();
      await sleep(delay);
      const responses = await Promise.all([running, second()]);
      return responses.map((response) => response.status);
    },
  );

const newEmail = () => `${randomUUID()}@example.test`;

async function answers(response, status, message) {
  assert.equal(response.status, status);
  if (message) assert.equal((await response.json()).message, message);
}

(async () => {
  const db = createDatabaseClient(process.env.DATABASE_URL);
  try {
    const newOrganization = async (name) =>
      (await db.organization.create({ data: { name } })).id;
    const organization = await newOrganization("members");
    const other = await newOrganization("members-other");

    const join = async (person, role, organizationId = organization) =>
      (
        await db.user.create({
          data: { organizationId, accountId: person.id, role },
        })
      ).id;
    const member = async (role, organizationId = organization) => {
      const account = await db.account.create({
        data: { emailCanonical: newEmail() },
      });
      const token = await createSession(db, account.id);
      const person = { ...account, cookie: `session=${token}` };
      return { ...person, memberId: await join(person, role, organizationId) };
    };

    const admin = await member("Administrador");
    const rogue = await member("Administrador");
    const rogueElsewhere = await join(rogue, "Administrador", other);
    const stranger = await member("Administrador", other);
    const operator = await member("Operador");
    const reader = await member("Consulta");
    const keeper = await member("EncargadoMaterial");
    // A membership without an account, as older data may have.
    const legacy = (
      await db.user.create({
        data: { organizationId: organization, role: "Consulta" },
      })
    ).id;

    const route = (organizationId = organization) =>
      `/organizations/${organizationId}`;
    const base = `${route()}/members`;
    const remove = (call, id, who = admin, organizationId = organization) =>
      call("DELETE", `${route(organizationId)}/members/${id}`, {
        cookie: who?.cookie,
      });
    const invite = (
      call,
      who,
      email = newEmail(),
      role = "Consulta",
      organizationId = organization,
    ) =>
      call("POST", `${route(organizationId)}/invitations`, {
        cookie: who.cookie,
        body: { email, role },
      });
    const queue = async (
      call,
      who,
      role = "Consulta",
      organizationId = organization,
    ) => {
      const email = newEmail();
      await answers(await invite(call, who, email, role, organizationId), 202);
      const row = await db.invitation.findFirstOrThrow({
        where: { organizationId, emailCanonical: email },
        include: { outbox: true },
      });
      const token = createOutboxCipher(KEY).decrypt(
        row.outbox.encryptedToken,
        row.id,
      );
      return { id: row.id, email, token, expiresAt: row.expiresAt };
    };
    const accept = (call, token) =>
      call("POST", "/invitations/accept-new", {
        body: { token, password: PASSWORD },
      });
    /** An invitation that reached the table without the member check. */
    const addressed = (email, organizationId) =>
      db.invitation.create({
        data: {
          organizationId,
          emailCanonical: email,
          role: "Administrador",
          tokenHash: randomUUID(),
          expiresAt: new Date(Date.now() + 3600000),
        },
      });
    const stored = (invitation) =>
      db.invitation.findUniqueOrThrow({ where: { id: invitation.id } });
    const pending = async (invitation) => {
      const row = await stored(invitation);
      return row.consumedAt === null && row.expiresAt > new Date();
    };
    const snapshot = async () => ({
      users: await db.user.findMany({ orderBy: { id: "asc" } }),
      invitations: await db.invitation.findMany({ orderBy: { id: "asc" } }),
      events: await db.auditEvent.findMany({ orderBy: { id: "asc" } }),
    });
    const events = (action, entityIds) =>
      db.auditEvent.findMany({
        where: { action, entityId: { in: entityIds } },
        orderBy: { entityId: "asc" },
      });

    const invitations = {};
    await withApp(KEY, async (call) => {
      // The way back in that removal has to close.
      invitations.backdoor = await queue(call, rogue, "Administrador");
      invitations.issued = await queue(call, rogue);
      invitations.expired = await queue(call, rogue);
      invitations.accepted = await queue(call, rogue);
      invitations.kept = await queue(call, admin);
      invitations.elsewhere = await queue(call, rogue, "Consulta", other);
      await answers(await accept(call, invitations.accepted.token), 200);
    });
    await db.invitation.update({
      where: { id: invitations.expired.id },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    invitations.toRogue = await addressed(rogue.emailCanonical, organization);
    invitations.toRogueElsewhere = await addressed(rogue.emailCanonical, other);

    // Seeing and removing members need no outbox key.
    await withApp(undefined, async (call) => {
      const listed = await call("GET", base, { cookie: admin.cookie });
      assert.equal(listed.status, 200);
      assert.equal(listed.headers.get("cache-control"), "no-store");
      const { members } = await listed.json();
      const rows = await db.user.findMany({
        where: { organizationId: organization },
        include: { account: true },
        orderBy: { id: "asc" },
      });
      assert.deepEqual(
        [...members].sort((a, b) => a.id.localeCompare(b.id)),
        rows
          .map(({ id, role, account }) => ({
            id,
            email: account?.emailCanonical ?? null,
            role,
          }))
          .sort((a, b) => a.id.localeCompare(b.id)),
      );
      assert.equal(members.find((item) => item.id === legacy).email, null);

      const before = await snapshot();
      for (const [who, status] of [
        [null, 403],
        [operator, 403],
        [reader, 403],
        [keeper, 403],
        [stranger, 404],
      ]) {
        await answers(await call("GET", base, { cookie: who?.cookie }), status);
        await answers(await remove(call, rogue.memberId, who), status);
      }
      for (const origin of [null, "https://evil.example.test"])
        await answers(
          await call("DELETE", `${base}/${rogue.memberId}`, {
            cookie: admin.cookie,
            origin,
          }),
          403,
        );
      for (const id of [
        stranger.memberId,
        rogueElsewhere,
        randomUUID(),
        "not-an-id",
      ])
        await answers(await remove(call, id), 404);
      await answers(await remove(call, stranger.memberId, admin, other), 404);
      await answers(
        await remove(call, admin.memberId),
        409,
        "You cannot remove yourself",
      );
      assert.deepEqual(await snapshot(), before);

      // Everything happens in one transaction, or nothing does.
      const fail = "RAISE EXCEPTION 'injected';";
      for (const trigger of [
        { event: "BEFORE UPDATE", table: "Invitation", body: fail },
        { event: "BEFORE INSERT", table: "AuditEvent", body: fail },
        {
          event: "AFTER DELETE",
          table: "User",
          body: fail,
          deferred: true,
        },
      ]) {
        await withTrigger(db, trigger, async () =>
          answers(await remove(call, rogue.memberId), 500),
        );
        assert.deepEqual(await snapshot(), before);
      }

      const removed = await remove(call, rogue.memberId.toUpperCase());
      assert.equal(removed.status, 200);
      assert.deepEqual(await removed.json(), { removed: true });
      assert.equal(
        await db.user.findUnique({ where: { id: rogue.memberId } }),
        null,
      );
      assert.ok(await db.account.findUnique({ where: { id: rogue.id } }));
      assert.ok(await db.user.findUnique({ where: { id: rogueElsewhere } }));
      await answers(await call("GET", base, { cookie: rogue.cookie }), 404);
      await answers(
        await call("GET", `${route(other)}/members`, { cookie: rogue.cookie }),
        200,
      );

      const closed = [
        invitations.backdoor,
        invitations.issued,
        invitations.toRogue,
      ];
      for (const invitation of closed)
        assert.equal(await pending(invitation), false);
      for (const invitation of [
        invitations.kept,
        invitations.elsewhere,
        invitations.toRogueElsewhere,
      ])
        assert.equal(await pending(invitation), true);
      for (const invitation of [invitations.expired, invitations.accepted])
        assert.deepEqual(
          (await stored(invitation)).expiresAt,
          before.invitations.find((row) => row.id === invitation.id).expiresAt,
        );

      const [event, ...repeated] = await events("member.removed", [
        rogue.memberId,
      ]);
      assert.equal(repeated.length, 0);
      assert.equal(event.organizationId, organization);
      assert.equal(event.actorAccountId, admin.id);
      assert.equal(event.entityType, "User");
      assert.deepEqual(event.before, {
        accountId: rogue.id,
        role: "Administrador",
      });
      assert.equal(event.after, null);
      const revocations = await db.auditEvent.findMany({
        where: { organizationId: organization, action: "invitation.revoked" },
      });
      assert.deepEqual(
        revocations.map((row) => row.entityId).sort(),
        closed.map((invitation) => invitation.id).sort(),
      );
      assert.ok(revocations.every((row) => row.actorAccountId === admin.id));

      await answers(await remove(call, rogue.memberId), 404);
      await answers(
        await accept(call, invitations.backdoor.token),
        400,
        "Invitation failed",
      );
      await answers(await remove(call, legacy), 200);
      assert.deepEqual((await events("member.removed", [legacy]))[0].before, {
        accountId: null,
        role: "Consulta",
      });

      // The person being removed controls how many invitations are pending, so
      // removal must not take a round trip for each of them.
      const prolific = await member("Administrador");
      const many = [];
      // Eight: looping either statement alone already passes the time limit.
      for (let count = 0; count < 8; count += 1)
        many.push(await addressed(prolific.emailCanonical, organization));
      await withSlowStatements(db, async () =>
        answers(await remove(call, prolific.memberId), 200),
      );
      for (const invitation of many)
        assert.equal(await pending(invitation), false);
      const closedAtOnce = await events(
        "invitation.revoked",
        many.map(({ id }) => id),
      );
      assert.equal(closedAtOnce.length, many.length);
      for (const row of closedAtOnce) {
        assert.equal(row.organizationId, organization);
        assert.equal(row.actorAccountId, admin.id);
        assert.equal(row.entityType, "Invitation");
        assert.equal(
          row.before.expiresAt,
          many.find(({ id }) => id === row.entityId).expiresAt.toISOString(),
        );
        assert.ok(row.after.expiresAt < row.before.expiresAt);
      }
    });

    // Two administrators who remove each other leave one of them.
    const duel = async (name, call) => {
      const id = await newOrganization(name);
      const first = await member("Administrador", id);
      const second = await member("Administrador", id);
      assert.deepEqual(
        await overlap(
          db,
          "AuditEvent",
          500,
          () => remove(call, second.memberId, first, id),
          () => remove(call, first.memberId, second, id),
        ),
        [200, 403],
      );
      assert.equal(
        await db.user.count({
          where: { organizationId: id, role: "Administrador" },
        }),
        1,
      );
    };

    await withApp(KEY, async (call) => {
      // Returning takes a new invitation.
      await answers(
        await invite(call, admin, rogue.emailCanonical, "Operador"),
        202,
      );
      await duel("members-duel", call);

      // A request already past the guard cannot invite after the removal.
      const leaving = await member("Administrador");
      const late = newEmail();
      assert.deepEqual(
        await overlap(
          db,
          "AuditEvent",
          500,
          () => remove(call, leaving.memberId),
          () => invite(call, leaving, late),
        ),
        [200, 403],
      );
      assert.equal(
        await db.invitation.count({ where: { emailCanonical: late } }),
        0,
      );

      // An invitation committed just before the removal is revoked by it.
      // Only issuing writes the outbox, so the removal itself is not slowed.
      const quick = await member("Administrador");
      const early = newEmail();
      assert.deepEqual(
        await overlap(
          db,
          "InvitationOutbox",
          500,
          () => invite(call, quick, early),
          () => remove(call, quick.memberId),
        ),
        [202, 200],
      );
      assert.equal(
        await pending(
          await db.invitation.findFirstOrThrow({
            where: { emailCanonical: early },
          }),
        ),
        false,
      );

      // Accepting first wins, and the two never deadlock.
      const sender = await member("Administrador");
      const racing = await queue(call, sender);
      assert.deepEqual(
        await overlap(
          db,
          "User",
          1000,
          () => accept(call, racing.token),
          () => remove(call, sender.memberId),
        ),
        [200, 200],
      );
      assert.ok((await stored(racing)).consumedAt);
      assert.equal((await events("invitation.revoked", [racing.id])).length, 0);
    });

    await withApp(KEY, async (call) => {
      // The role is read again under the lock: a demotion counts, not only a
      // removal. The holder demotes while the request waits past the guard.
      const demotedWhileWaiting = async (send) => {
        const caller = await member("Administrador");
        let sent;
        await db.$transaction(async (tx) => {
          await tx.$queryRaw`SELECT id FROM "Organization" WHERE id = ${organization}::uuid FOR UPDATE`;
          sent = send(caller);
          await sleep(1000);
          await tx.user.update({
            where: { id: caller.memberId },
            data: { role: "Consulta" },
          });
        });
        await answers(await sent, 403);
      };
      const bystander = await member("Consulta");
      await demotedWhileWaiting((who) => remove(call, bystander.memberId, who));
      assert.ok(
        await db.user.findUnique({ where: { id: bystander.memberId } }),
      );
      const refused = newEmail();
      await demotedWhileWaiting((who) => invite(call, who, refused));
      assert.equal(
        await db.invitation.count({ where: { emailCanonical: refused } }),
        0,
      );

      // Removing first wins too, on both ways of accepting.
      for (const withSession of [false, true]) {
        const sender = await member("Administrador");
        const invited = withSession
          ? await member("Administrador", other)
          : null;
        const email = invited?.emailCanonical ?? newEmail();
        await answers(await invite(call, sender, email), 202);
        const row = await db.invitation.findFirstOrThrow({
          where: { organizationId: organization, emailCanonical: email },
          include: { outbox: true },
        });
        const token = createOutboxCipher(KEY).decrypt(
          row.outbox.encryptedToken,
          row.id,
        );
        // Slow only the last statement: the removal also records a revocation.
        const slow = {
          event: "BEFORE INSERT",
          table: "AuditEvent",
          body: "IF NEW.action = 'member.removed' THEN PERFORM pg_sleep(2); END IF; RETURN NEW;",
        };
        await withTrigger(db, slow, async () => {
          const removing = remove(call, sender.memberId);
          await sleep(500);
          await answers(
            await (invited
              ? call("POST", "/invitations/accept", {
                  cookie: invited.cookie,
                  body: { token },
                })
              : accept(call, token)),
            400,
            "Invitation failed",
          );
          await answers(await removing, 200);
        });
        assert.equal((await stored(row)).consumedAt, null);
      }
    });

    // Inviting past the guard stays refused whatever the server defaults to.
    const inheritedOptions = process.env.PGOPTIONS;
    process.env.PGOPTIONS =
      "-c default_transaction_isolation=repeatable\\ read";
    try {
      await withApp(KEY, async (call) => {
        const leaving = await member("Administrador");
        const late = newEmail();
        assert.deepEqual(
          await overlap(
            db,
            "AuditEvent",
            500,
            () => remove(call, leaving.memberId),
            () => invite(call, leaving, late),
          ),
          [200, 403],
        );
        assert.equal(
          await db.invitation.count({ where: { emailCanonical: late } }),
          0,
        );
      });
    } finally {
      if (inheritedOptions === undefined) delete process.env.PGOPTIONS;
      else process.env.PGOPTIONS = inheritedOptions;
    }

    // The answer holds whatever isolation level the server defaults to.
    const previousOptions = process.env.PGOPTIONS;
    process.env.PGOPTIONS =
      "-c default_transaction_isolation=repeatable\\ read";
    try {
      await withApp(undefined, (call) => duel("members-strict", call));
    } finally {
      if (previousOptions === undefined) delete process.env.PGOPTIONS;
      else process.env.PGOPTIONS = previousOptions;
    }
  } finally {
    await db.$disconnect();
  }
})().catch((error) => {
  process.stderr.write(`${error.stack}\n`);
  process.exitCode = 1;
});
