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
const OWN = "You cannot change your own role";

const newEmail = () => `${randomUUID()}@example.test`;

async function answers(response, status, message) {
  assert.equal(response.status, status);
  if (message) assert.equal((await response.json()).message, message);
}

async function withApp(use) {
  process.env.APP_PUBLIC_URL = `${ORIGIN}/`;
  process.env.TRUSTED_PROXIES = "127.0.0.1";
  process.env.INVITATION_OUTBOX_ENCRYPTION_KEY = KEY;
  const app = await createApp();
  await app.listen(0, "127.0.0.1");
  const api = `http://127.0.0.1:${app.getHttpServer().address().port}/api/v1`;
  let clients = 0;
  const call = (
    method,
    route,
    { cookie, origin = ORIGIN, body, type = "application/json" } = {},
  ) =>
    globalThis.fetch(`${api}${route}`, {
      method,
      headers: {
        // Each request acts as its own client for the public rate limit.
        "x-forwarded-for": `203.0.113.${(clients += 1)}`,
        ...(origin && { origin }),
        ...(cookie && { cookie }),
        ...(body !== undefined && { "content-type": type }),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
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

/**
 * Send the second request while the first one is still inside its transaction,
 * held there by a slow insert into `table`. Choose one only the first writes
 * to, or the second slows down too and its own transaction times out.
 */
const overlap = (db, table, first, second, delay = 500) =>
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

(async () => {
  const db = createDatabaseClient(process.env.DATABASE_URL);
  try {
    const newOrganization = async (name) =>
      (await db.organization.create({ data: { name } })).id;
    const organization = await newOrganization("roles");
    const other = await newOrganization("roles-other");
    const join = async (person, role, organizationId) =>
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
      return {
        ...person,
        memberId: await join(person, role, organizationId),
      };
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

    const base = (organizationId = organization) =>
      `/organizations/${organizationId}`;
    const change = (
      call,
      id,
      role,
      { who = admin, organizationId = organization, ...options } = {},
    ) =>
      call("PATCH", `${base(organizationId)}/members/${id}`, {
        cookie: who?.cookie,
        body: { role },
        ...options,
      });
    const members = (call, who) =>
      call("GET", `${base()}/members`, { cookie: who.cookie });
    const invite = (
      call,
      who,
      email,
      role = "Consulta",
      organizationId = organization,
    ) =>
      call("POST", `${base(organizationId)}/invitations`, {
        cookie: who.cookie,
        body: { email, role },
      });
    const queue = async (call, who, role, organizationId = organization) => {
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
      return { id: row.id, token };
    };
    const pending = async ({ id }) => {
      const row = await db.invitation.findUniqueOrThrow({ where: { id } });
      return row.consumedAt === null && row.expiresAt > new Date();
    };
    const roleOf = async (id) =>
      (await db.user.findUniqueOrThrow({ where: { id } })).role;
    const snapshot = async () => ({
      users: await db.user.findMany({ orderBy: { id: "asc" } }),
      invitations: await db.invitation.findMany({ orderBy: { id: "asc" } }),
      events: await db.auditEvent.findMany({ orderBy: { id: "asc" } }),
    });
    const changes = (entityId) =>
      db.auditEvent.findMany({
        where: { action: "member.role_changed", entityId },
        orderBy: { createdAt: "asc" },
      });

    await withApp(async (call) => {
      // The way back that a demotion has to close.
      const backdoor = await queue(call, rogue, "Administrador");
      const issued = await queue(call, rogue, "Consulta");
      const kept = await queue(call, admin, "Consulta");
      const elsewhere = await queue(call, rogue, "Consulta", other);

      const before = await snapshot();
      for (const [who, status] of [
        [null, 403],
        [operator, 403],
        [reader, 403],
        [keeper, 403],
        [stranger, 404],
      ])
        await answers(
          await change(call, rogue.memberId, "Consulta", { who }),
          status,
        );
      // The route's own permission refuses before the body is looked at.
      await answers(
        await change(call, rogue.memberId, "nope", { who: operator }),
        403,
      );
      for (const origin of [null, "https://evil.example.test"])
        await answers(
          await change(call, rogue.memberId, "Consulta", { origin }),
          403,
        );
      await answers(
        await change(call, rogue.memberId, "Consulta", { type: "text/plain" }),
        415,
      );
      for (const role of [
        undefined,
        null,
        1,
        "",
        "administrador",
        "toString",
        ["Consulta"],
      ])
        await answers(await change(call, rogue.memberId, role), 400);
      for (const id of [
        stranger.memberId,
        rogueElsewhere,
        randomUUID(),
        "not-an-id",
      ])
        await answers(await change(call, id, "Consulta"), 404);
      for (const role of ["Consulta", "Administrador"])
        await answers(await change(call, admin.memberId, role), 409, OWN);
      assert.deepEqual(await snapshot(), before);

      // Everything happens in one transaction, or nothing does.
      const fail = "RAISE EXCEPTION 'injected';";
      for (const trigger of [
        { event: "BEFORE UPDATE", table: "Invitation", body: fail },
        { event: "BEFORE INSERT", table: "AuditEvent", body: fail },
        { event: "AFTER UPDATE", table: "User", body: fail, deferred: true },
      ]) {
        await withTrigger(db, trigger, async () =>
          answers(await change(call, rogue.memberId, "Consulta"), 500),
        );
        assert.deepEqual(await snapshot(), before);
      }

      // Not a demotion: only the role and its record change.
      const changed = await change(
        call,
        operator.memberId.toUpperCase(),
        "EncargadoMaterial",
      );
      assert.equal(changed.status, 200);
      assert.deepEqual(await changed.json(), { updated: true });
      assert.equal(await roleOf(operator.memberId), "EncargadoMaterial");
      const [record, ...more] = await changes(operator.memberId);
      assert.equal(more.length, 0);
      assert.equal(record.organizationId, organization);
      assert.equal(record.actorAccountId, admin.id);
      assert.equal(record.entityType, "User");
      assert.deepEqual(record.before, { role: "Operador" });
      assert.deepEqual(record.after, { role: "EncargadoMaterial" });
      assert.deepEqual((await snapshot()).invitations, before.invitations);
      // The same role again writes nothing.
      const unchanged = await snapshot();
      await answers(
        await change(call, operator.memberId, "EncargadoMaterial"),
        200,
      );
      assert.deepEqual(await snapshot(), unchanged);

      // It applies from the next request, with the same session.
      await answers(await members(call, reader), 403);
      await answers(await change(call, reader.memberId, "Administrador"), 200);
      await answers(await members(call, reader), 200);
      await answers(await change(call, reader.memberId, "Consulta"), 200);
      await answers(await members(call, reader), 403);

      // An administrator who stops being one loses their pending invitations.
      await answers(await change(call, rogue.memberId, "Operador"), 200);
      assert.equal(await roleOf(rogue.memberId), "Operador");
      assert.equal(await roleOf(rogueElsewhere), "Administrador");
      for (const invitation of [backdoor, issued])
        assert.equal(await pending(invitation), false);
      for (const invitation of [kept, elsewhere])
        assert.equal(await pending(invitation), true);
      const revocations = await db.auditEvent.findMany({
        where: { organizationId: organization, action: "invitation.revoked" },
      });
      assert.deepEqual(
        revocations.map((row) => row.entityId).sort(),
        [backdoor.id, issued.id].sort(),
      );
      assert.ok(revocations.every((row) => row.actorAccountId === admin.id));
      await answers(
        await call("POST", "/invitations/accept-new", {
          body: { token: backdoor.token, password: PASSWORD },
        }),
        400,
        "Invitation failed",
      );
      await answers(await members(call, rogue), 403);

      await answers(await change(call, legacy, "Operador"), 200);
      assert.equal(await roleOf(legacy), "Operador");

      // Addressed to a member: only ceasing to be Administrador revokes it.
      const addressed = (email) =>
        db.invitation.create({
          data: {
            organizationId: organization,
            emailCanonical: email,
            role: "Administrador",
            tokenHash: randomUUID(),
            expiresAt: new Date(Date.now() + 3600000),
          },
        });
      const toKeeper = await addressed(keeper.emailCanonical);
      await answers(await change(call, keeper.memberId, "Operador"), 200);
      assert.equal(await pending(toKeeper), true);
      const chief = await member("Administrador");
      const toChief = await addressed(chief.emailCanonical);
      await answers(await change(call, chief.memberId, "Operador"), 200);
      assert.equal(await pending(toChief), false);

      // Two administrators who demote each other leave one of them.
      const duel = await newOrganization("roles-duel");
      const first = await member("Administrador", duel);
      const second = await member("Administrador", duel);
      const demote = (who, target) =>
        change(call, target.memberId, "Consulta", {
          who,
          organizationId: duel,
        });
      assert.deepEqual(
        await overlap(
          db,
          "AuditEvent",
          () => demote(first, second),
          () => demote(second, first),
        ),
        [200, 403],
      );
      assert.equal(await roleOf(first.memberId), "Administrador");

      // Inviting while being demoted: refused afterwards, revoked beforehand.
      const late = await member("Administrador", duel);
      const lateEmail = newEmail();
      assert.deepEqual(
        await overlap(
          db,
          "AuditEvent",
          () => demote(first, late),
          () => invite(call, late, lateEmail, "Administrador", duel),
        ),
        [200, 403],
      );
      assert.equal(
        await db.invitation.count({ where: { emailCanonical: lateEmail } }),
        0,
      );
      const early = await member("Administrador", duel);
      const earlyEmail = newEmail();
      assert.deepEqual(
        await overlap(
          db,
          "InvitationOutbox",
          () => invite(call, early, earlyEmail, "Administrador", duel),
          () => demote(first, early),
        ),
        [202, 200],
      );
      assert.equal(
        await pending(
          await db.invitation.findFirstOrThrow({
            where: { emailCanonical: earlyEmail },
          }),
        ),
        false,
      );

      // Accepting while its issuer is demoted: both finish, never a deadlock.
      const sender = await member("Administrador", duel);
      const racing = await queue(call, sender, "Consulta", duel);
      assert.deepEqual(
        await overlap(
          db,
          "User",
          () =>
            call("POST", "/invitations/accept-new", {
              body: { token: racing.token, password: PASSWORD },
            }),
          () => demote(first, sender),
          1000,
        ),
        [200, 200],
      );
      assert.ok(
        (await db.invitation.findUniqueOrThrow({ where: { id: racing.id } }))
          .consumedAt,
      );
    });
    console.log("PASS member role change");
    process.exitCode = 0;
  } finally {
    await db.$disconnect();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
