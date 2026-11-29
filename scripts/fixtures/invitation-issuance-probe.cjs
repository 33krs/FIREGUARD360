if (process.env.FIREGUARD_TEST_ISOLATED !== "1") {
  throw new Error("An explicitly isolated test database is required");
}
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
const { digestInvitationToken } = require(
  path.join(root, "modules/organizaciones/dominio/invitation-token.js"),
);
const { createSession } = require(
  path.join(root, "modules/identidad/aplicacion/session-service.js"),
);

const ORIGIN = "https://app.example.test";
const KEY = randomBytes(32).toString("base64");

/** Run against the real application, with or without the outbox key. */
async function withApp(key, use) {
  process.env.APP_PUBLIC_URL = `${ORIGIN}/`;
  if (key === undefined) delete process.env.INVITATION_OUTBOX_ENCRYPTION_KEY;
  else process.env.INVITATION_OUTBOX_ENCRYPTION_KEY = key;
  const app = await createApp();
  await app.listen(0, "127.0.0.1");
  try {
    await use(`http://127.0.0.1:${app.getHttpServer().address().port}/api/v1`);
  } finally {
    await app.close();
  }
}

const newEmail = () => `${randomUUID()}@example.test`;

/** A slow insert makes five requests overlap, so only the lock can hold a cap. */
async function overlapping(db, send) {
  await db.$executeRawUnsafe(
    `CREATE FUNCTION slow_audit() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN PERFORM pg_sleep(0.2); RETURN NEW; END; $$`,
  );
  await db.$executeRawUnsafe(
    `CREATE TRIGGER slow_audit BEFORE INSERT ON "AuditEvent" FOR EACH ROW EXECUTE FUNCTION slow_audit()`,
  );
  try {
    return await Promise.all(Array.from({ length: 5 }, send));
  } finally {
    await db.$executeRawUnsafe(`DROP TRIGGER slow_audit ON "AuditEvent"`);
    await db.$executeRawUnsafe(`DROP FUNCTION slow_audit()`);
  }
}

(async () => {
  const db = createDatabaseClient(process.env.DATABASE_URL);
  try {
    const organization = await db.organization.create({
      data: { name: "issuance" },
    });
    const other = await db.organization.create({ data: { name: "other" } });
    const member = async (role, organizationId = organization.id) => {
      const account = await db.account.create({
        data: { emailCanonical: newEmail() },
      });
      await db.user.create({
        data: { organizationId, accountId: account.id, role },
      });
      const token = await createSession(db, account.id);
      return { account, cookie: `session=${token}` };
    };
    const admin = await member("Administrador");
    const stranger = await member("Administrador", other.id);
    const state = async () => ({
      invitations: await db.invitation.count(),
      outbox: await db.invitationOutbox.count(),
      events: await db.auditEvent.count(),
    });

    await withApp(KEY, async (api) => {
      const invite = (
        body,
        {
          cookie = admin.cookie,
          origin = ORIGIN,
          type = "application/json",
          organizationId = organization.id,
        } = {},
      ) =>
        globalThis.fetch(`${api}/organizations/${organizationId}/invitations`, {
          method: "POST",
          headers: {
            "content-type": type,
            ...(origin && { origin }),
            ...(cookie && { cookie }),
          },
          body: typeof body === "string" ? body : JSON.stringify(body),
        });
      const valid = { email: newEmail(), role: "Consulta" };

      // Who may issue: nothing is written for anyone else.
      const before = await state();
      const refused = [
        [{ cookie: null }, 403],
        [{ cookie: (await member("Consulta")).cookie }, 403],
        [{ cookie: (await member("Operador")).cookie }, 403],
        [{ cookie: (await member("EncargadoMaterial")).cookie }, 403],
        [{ cookie: stranger.cookie }, 404],
        [{ organizationId: other.id }, 404],
        [{ organizationId: randomUUID() }, 404],
        [{ organizationId: "not-an-id" }, 404],
        [{ origin: null }, 403],
        [{ origin: "https://evil.example" }, 403],
        [{ type: "text/plain" }, 415],
      ];
      for (const [options, status] of refused) {
        const response = await invite(valid, options);
        assert.equal(response.status, status, JSON.stringify(options));
      }
      for (const body of [
        {},
        [],
        { email: valid.email },
        { role: "Consulta" },
        { ...valid, role: "Owner" },
        { ...valid, role: "constructor" },
        { ...valid, role: ["Consulta"] },
        { ...valid, email: 7 },
        { ...valid, email: " \t " },
        { ...valid, email: "not-an-email" },
        { ...valid, email: "a@example.test, b@example.test" },
        { ...valid, email: "Name <a@example.test>" },
        { ...valid, email: "a\u0000@example.test" },
        { ...valid, email: "ñ@example.test" },
        { ...valid, email: `${"a".repeat(242)}@example.test` },
      ]) {
        const response = await invite(body);
        assert.equal(response.status, 400, JSON.stringify(body));
      }
      assert.deepEqual(await state(), before);

      // Queued: normalized, encrypted, recorded, and the token stays inside.
      const email = newEmail();
      const response = await invite(
        {
          email: `  ${email.toUpperCase()} `,
          role: "Administrador",
          organizationId: other.id,
          invitedByAccountId: stranger.account.id,
        },
        { organizationId: organization.id.toUpperCase() },
      );
      assert.equal(response.status, 202);
      assert.deepEqual(await response.json(), { queued: true });
      const invitation = await db.invitation.findFirstOrThrow({
        where: { emailCanonical: email },
        include: { outbox: true },
      });
      assert.equal(invitation.organizationId, organization.id);
      assert.equal(invitation.role, "Administrador");
      assert.equal(invitation.outbox.sentAt, null);
      const token = createOutboxCipher(KEY).decrypt(
        invitation.outbox.encryptedToken,
        invitation.id,
      );
      assert.equal(digestInvitationToken(token), invitation.tokenHash);
      const event = await db.auditEvent.findFirstOrThrow({
        where: { entityId: invitation.id },
      });
      assert.equal(event.organizationId, organization.id);
      assert.equal(event.actorAccountId, admin.account.id);

      // Conflicts leave everything as it was.
      const queued = await state();
      const pending = await invite({ email, role: "Consulta" });
      assert.equal(pending.status, 409);
      assert.equal(
        (await pending.json()).message,
        "An invitation is already pending",
      );
      const existing = await invite({
        email: admin.account.emailCanonical,
        role: "Consulta",
      });
      assert.equal(existing.status, 409);
      assert.equal(
        (await existing.json()).message,
        "That email already belongs to a member",
      );
      assert.deepEqual(await state(), queued);

      // A member of another organization can be invited here.
      const elsewhere = await invite({
        email: stranger.account.emailCanonical,
        role: "Operador",
      });
      assert.equal(elsewhere.status, 202);

      // Simultaneous requests for one email queue a single invitation.
      const same = { email: newEmail(), role: "Consulta" };
      const results = await Promise.all(
        Array.from({ length: 5 }, () => invite(same)),
      );
      assert.deepEqual(
        results.map((result) => result.status).sort(),
        [202, 409, 409, 409, 409],
      );

      // S4 and the length assumption: every role and 254 characters pass.
      for (const role of [
        "Consulta",
        "Operador",
        "EncargadoMaterial",
        "Administrador",
      ])
        assert.equal(
          (await invite({ email: newEmail(), role })).status,
          202,
          role,
        );
      const longest = {
        email: `${"a".repeat(241)}@example.test`,
        role: "Consulta",
      };
      assert.equal((await invite(longest)).status, 202);
      // S2: a form body is not JSON.
      const form = await invite("email=a%40example.test&role=Consulta", {
        type: "application/x-www-form-urlencoded",
      });
      assert.equal(form.status, 415);
      // S1: permission held in another organization grants nothing here.
      await db.user.create({
        data: {
          organizationId: organization.id,
          accountId: stranger.account.id,
          role: "Consulta",
        },
      });
      const reader = await invite(
        { email: newEmail(), role: "Consulta" },
        { cookie: stranger.cookie },
      );
      assert.equal(reader.status, 403);

      // The daily limit is per organization and counts queued invitations only.
      const busy = await db.organization.create({ data: { name: "busy" } });
      const chief = await member("Administrador", busy.id);
      const record = (count, hoursAgo, action = "invitation.issued") =>
        db.auditEvent.createMany({
          data: Array.from({ length: count }, () => ({
            organizationId: busy.id,
            actorAccountId: chief.account.id,
            action,
            entityType: "Invitation",
            entityId: randomUUID(),
            createdAt: new Date(Date.now() - hoursAgo * 60 * 60 * 1000),
          })),
        });
      await record(60, 24.1);
      await record(60, 1, "invitation.accepted");
      await record(48, 23.9);
      const asChief = (body) =>
        invite(body, { cookie: chief.cookie, organizationId: busy.id });
      const anyone = () => ({ email: newEmail(), role: "Consulta" });
      const fortyNinth = anyone();
      assert.equal((await asChief(fortyNinth)).status, 202);
      assert.equal((await asChief(fortyNinth)).status, 409);
      // Simultaneous requests cannot share the last place.
      const rush = await overlapping(db, () => asChief(anyone()));
      assert.deepEqual(
        rush.map((result) => result.status).sort(),
        [202, 429, 429, 429, 429],
      );
      const full = await state();
      const over = await asChief(anyone());
      assert.equal(over.status, 429);
      assert.equal((await over.json()).message, "Invitation limit reached");
      assert.equal((await asChief(fortyNinth)).status, 409);
      // S1: the allowance belongs to the organization, not to each administrator.
      const deputy = await member("Administrador", busy.id);
      const shared = await invite(anyone(), {
        cookie: deputy.cookie,
        organizationId: busy.id,
      });
      assert.equal(shared.status, 429);
      assert.deepEqual(await state(), full);
      // Another organization keeps its own allowance.
      assert.equal((await invite(anyone())).status, 202);
    });

    // The cap holds whatever isolation level the server defaults to. One session
    // each: simultaneous requests of a single session conflict before the cap.
    const strict = await db.organization.create({ data: { name: "strict" } });
    const officers = [];
    for (let i = 0; i < 5; i += 1)
      officers.push(await member("Administrador", strict.id));
    await db.auditEvent.createMany({
      data: Array.from({ length: 49 }, () => ({
        organizationId: strict.id,
        action: "invitation.issued",
        entityType: "Invitation",
        entityId: randomUUID(),
      })),
    });
    process.env.PGOPTIONS =
      "-c default_transaction_isolation=repeatable\\ read";
    await withApp(KEY, async (api) => {
      const rush = await overlapping(db, (_, i) =>
        globalThis.fetch(`${api}/organizations/${strict.id}/invitations`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            origin: ORIGIN,
            cookie: officers[i].cookie,
          },
          body: JSON.stringify({ email: newEmail(), role: "Consulta" }),
        }),
      );
      assert.deepEqual(
        rush.map((result) => result.status).sort(),
        [202, 429, 429, 429, 429],
        "default isolation: repeatable read",
      );
    });
    delete process.env.PGOPTIONS;

    // Without a usable key the route does not exist, and login keeps working.
    for (const key of [undefined, "not-a-key"]) {
      await withApp(key, async (api) => {
        const post = (url) =>
          globalThis.fetch(url, {
            method: "POST",
            headers: {
              "content-type": "application/json",
              origin: ORIGIN,
              cookie: admin.cookie,
            },
            body: "{}",
          });
        const disabled = await post(
          `${api}/organizations/${organization.id}/invitations`,
        );
        assert.equal(disabled.status, 404);
        assert.equal((await post(`${api}/login`)).status, 400);
      });
    }
  } finally {
    await db.$disconnect();
  }
})().catch((error) => {
  require("node:console").error(error);
  process.exitCode = 1;
});
