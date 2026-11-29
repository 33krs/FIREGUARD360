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
// Organization code runs as the API's database user, which row-level security
// restricts; the owner above prepares and checks.
const appDb = createDatabaseClient(process.env.APP_DATABASE_URL);
const { createOutboxCipher } = require(
  path.join(
    root,
    "modules/organizaciones/infraestructura/outbox-encryption.js",
  ),
);
const { createSession } = require(
  path.join(root, "modules/identidad/aplicacion/session-service.js"),
);
const { deliverInvitation } = require(
  path.join(root, "modules/organizaciones/aplicacion/invitation-delivery.js"),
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

/** Slow one insert so a second request arrives while the first holds its lock. */
async function whileSlow(db, table, run) {
  await db.$executeRawUnsafe(
    `CREATE FUNCTION slow_insert() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN PERFORM pg_sleep(2); RETURN NEW; END; $$`,
  );
  await db.$executeRawUnsafe(
    `CREATE TRIGGER slow_insert BEFORE INSERT ON "${table}" FOR EACH ROW EXECUTE FUNCTION slow_insert()`,
  );
  try {
    return await run();
  } finally {
    await db.$executeRawUnsafe(`DROP TRIGGER slow_insert ON "${table}"`);
    await db.$executeRawUnsafe(`DROP FUNCTION slow_insert()`);
  }
}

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
    const person = async (role, organizationId) => {
      const account = await db.account.create({
        data: { emailCanonical: newEmail() },
      });
      if (role)
        await db.user.create({
          data: { organizationId, accountId: account.id, role },
        });
      const token = await createSession(db, account.id);
      return { ...account, cookie: `session=${token}` };
    };
    const organization = await newOrganization("revocation");
    const other = await newOrganization("revocation-other");
    const admin = await person("Administrador", organization);
    const stranger = await person("Administrador", other);
    const registered = await person();
    const base = `/organizations/${organization}/invitations`;

    const queue = async (
      call,
      email,
      role,
      who = admin,
      organizationId = organization,
    ) => {
      const response = await call(
        "POST",
        `/organizations/${organizationId}/invitations`,
        { cookie: who.cookie, body: { email, role } },
      );
      assert.equal(response.status, 202);
      const row = await db.invitation.findFirstOrThrow({
        where: { organizationId, emailCanonical: email },
        orderBy: { expiresAt: "desc" },
        include: { outbox: true },
      });
      const token = createOutboxCipher(KEY).decrypt(
        row.outbox.encryptedToken,
        row.id,
      );
      return { id: row.id, email, token, expiresAt: row.expiresAt };
    };
    const invited = {};
    await withApp(KEY, async (call) => {
      for (const [name, role] of [
        ["mistyped", "Administrador"],
        ["joined", "Operador"],
        ["stale", "Consulta"],
        ["acceptFirst", "Consulta"],
        ["revokeFirst", "Consulta"],
        ["twice", "Consulta"],
        ["strict", "Consulta"],
      ])
        invited[name] = await queue(call, newEmail(), role);
      invited.known = await queue(call, registered.emailCanonical, "Operador");
      invited.elsewhere = await queue(
        call,
        newEmail(),
        "Consulta",
        stranger,
        other,
      );
    });
    const { mistyped, joined, stale, known, elsewhere } = invited;
    await db.invitation.update({
      where: { id: stale.id },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    const membership = (emailCanonical) =>
      db.user.findFirst({
        where: {
          organizationId: organization,
          account: { emailCanonical },
        },
      });
    const snapshot = async () => ({
      invitations: await db.invitation.findMany({ orderBy: { id: "asc" } }),
      events: await db.auditEvent.count(),
    });

    // Listing and revoking need login, not the key that queued the invitations.
    await withApp(undefined, async (call) => {
      const list = async () => {
        const response = await call("GET", base, { cookie: admin.cookie });
        assert.equal(response.status, 200);
        assert.equal(response.headers.get("cache-control"), "no-store");
        return (await response.json()).invitations;
      };
      const revoke = (id, options = {}) =>
        call("DELETE", `${base}/${id}`, { cookie: admin.cookie, ...options });
      const accept = ({ token }) =>
        call("POST", "/invitations/accept-new", {
          body: { token, password: PASSWORD },
        });

      // Only this organization's pending invitations, and never the token.
      const pending = await list();
      assert.deepEqual(
        pending.map((item) => item.id).sort(),
        [
          mistyped,
          joined,
          invited.acceptFirst,
          invited.revokeFirst,
          invited.twice,
          invited.strict,
          known,
        ]
          .map((item) => item.id)
          .sort(),
      );
      assert.deepEqual(
        pending.find((item) => item.id === mistyped.id),
        {
          id: mistyped.id,
          email: mistyped.email,
          role: "Administrador",
          expiresAt: mistyped.expiresAt.toISOString(),
        },
      );

      const outsiders = [
        [null, 403],
        [(await person("Consulta", organization)).cookie, 403],
        [(await person("Operador", organization)).cookie, 403],
        [(await person("EncargadoMaterial", organization)).cookie, 403],
        [stranger.cookie, 404],
      ];
      const before = await snapshot();
      for (const [cookie, status] of outsiders) {
        await answers(await call("GET", base, { cookie }), status);
        await answers(await revoke(mistyped.id, { cookie }), status);
      }
      for (const origin of [null, "https://evil.test"])
        await answers(await revoke(mistyped.id, { origin }), 403);
      for (const id of [elsewhere.id, randomUUID(), "not-an-id", stale.id])
        await answers(await revoke(id), 404);
      // Another organization's path does not reach this invitation either.
      await answers(
        await call(
          "DELETE",
          `/organizations/${other}/invitations/${mistyped.id}`,
          { cookie: stranger.cookie },
        ),
        404,
      );
      assert.deepEqual(await snapshot(), before);

      // The change and its audit event are kept or lost together, whether the
      // event fails to be written or the commit fails after it was written.
      for (const trigger of [
        `TRIGGER injected BEFORE INSERT ON "AuditEvent" FOR EACH ROW`,
        `TRIGGER injected AFTER UPDATE ON "Invitation" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW`,
      ]) {
        const table = trigger.includes("AuditEvent")
          ? "AuditEvent"
          : "Invitation";
        const kind = table === "Invitation" ? "CONSTRAINT " : "";
        await db.$executeRawUnsafe(
          `CREATE FUNCTION injected() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'injected'; END; $$`,
        );
        await db.$executeRawUnsafe(
          `CREATE ${kind}${trigger} EXECUTE FUNCTION injected()`,
        );
        try {
          await answers(await revoke(mistyped.id), 500);
        } finally {
          await db.$executeRawUnsafe(`DROP TRIGGER injected ON "${table}"`);
          await db.$executeRawUnsafe(`DROP FUNCTION injected()`);
        }
        assert.deepEqual(await snapshot(), before);
      }

      // An accepted invitation cannot be revoked, and the caller is told.
      await answers(await accept(joined), 200);
      assert.equal(
        (await list()).some((item) => item.id === joined.id),
        false,
      );
      const consumed = await snapshot();
      await answers(
        await revoke(joined.id),
        409,
        "Invitation already accepted",
      );
      assert.deepEqual(await snapshot(), consumed);

      const revoked = await revoke(mistyped.id.toUpperCase());
      assert.equal(revoked.status, 200);
      assert.deepEqual(await revoked.json(), { revoked: true });
      await answers(await accept(mistyped), 400, "Invitation failed");
      assert.equal(await membership(mistyped.email), null);
      assert.equal(
        (await list()).some((item) => item.id === mistyped.id),
        false,
      );
      const event = await db.auditEvent.findFirstOrThrow({
        where: { entityId: mistyped.id, action: "invitation.revoked" },
      });
      assert.equal(event.organizationId, organization);
      assert.equal(event.actorAccountId, admin.id);
      assert.equal(event.before.expiresAt, mistyped.expiresAt.toISOString());
      assert.ok(new Date(event.after.expiresAt) < mistyped.expiresAt);
      const once = await snapshot();
      await answers(await revoke(mistyped.id), 404);
      assert.deepEqual(await snapshot(), once);

      // An existing account cannot use a revoked invitation either.
      await answers(await revoke(known.id), 200);
      await answers(
        await call("POST", "/invitations/accept", {
          cookie: registered.cookie,
          body: { token: known.token },
        }),
        400,
        "Invitation failed",
      );
      assert.equal(await membership(registered.emailCanonical), null);

      // Whichever of accepting and revoking locks first wins.
      const accepted = await whileSlow(db, "User", async () => {
        const accepting = accept(invited.acceptFirst);
        await sleep(1000);
        return Promise.all([accepting, revoke(invited.acceptFirst.id)]);
      });
      assert.deepEqual(
        accepted.map((response) => response.status),
        [200, 409],
      );
      const refused = await whileSlow(db, "AuditEvent", async () => {
        const revoking = revoke(invited.revokeFirst.id);
        await sleep(500);
        return Promise.all([revoking, accept(invited.revokeFirst)]);
      });
      assert.deepEqual(
        refused.map((response) => response.status),
        [200, 400],
      );
      assert.equal(await membership(invited.revokeFirst.email), null);

      const twice = await whileSlow(db, "AuditEvent", async () => {
        const first = revoke(invited.twice.id);
        await sleep(500);
        return Promise.all([first, revoke(invited.twice.id)]);
      });
      assert.deepEqual(
        twice.map((response) => response.status),
        [200, 404],
      );
      assert.equal(
        await db.auditEvent.count({
          where: { entityId: invited.twice.id, action: "invitation.revoked" },
        }),
        1,
      );
    });

    // The answer holds whatever isolation level the server defaults to.
    const previousOptions = process.env.PGOPTIONS;
    process.env.PGOPTIONS =
      "-c default_transaction_isolation=repeatable\\ read";
    try {
      await withApp(undefined, async (call) => {
        const raced = await whileSlow(db, "User", async () => {
          const accepting = call("POST", "/invitations/accept-new", {
            body: { token: invited.strict.token, password: PASSWORD },
          });
          await sleep(1000);
          return Promise.all([
            accepting,
            call("DELETE", `${base}/${invited.strict.id}`, {
              cookie: admin.cookie,
            }),
          ]);
        });
        assert.deepEqual(
          raced.map((response) => response.status),
          [200, 409],
        );
      });
    } finally {
      if (previousOptions === undefined) delete process.env.PGOPTIONS;
      else process.env.PGOPTIONS = previousOptions;
    }

    await withApp(KEY, async (call) => {
      // The email is free again, and only the new token is ever sent.
      const again = await queue(call, mistyped.email, "Consulta");
      const sent = [];
      let attempts = 0;
      while (
        await deliverInvitation(
          appDb,
          createOutboxCipher(KEY),
          { send: async (message) => sent.push(message.token) },
          (invitation) => invitation,
          // Rows of earlier probes cannot be decrypted with this key.
          () => {},
        )
      )
        assert.ok((attempts += 1) < 500, "delivery did not finish");
      assert.ok(sent.includes(again.token));
      for (const { token } of [mistyped, known, invited.revokeFirst])
        assert.equal(sent.includes(token), false);

      // Revoking does not give back the daily allowance.
      const capped = await newOrganization("revocation-capped");
      const chief = await person("Administrador", capped);
      await db.auditEvent.createMany({
        data: Array.from({ length: 49 }, () => ({
          organizationId: capped,
          action: "invitation.issued",
          entityType: "Invitation",
          entityId: randomUUID(),
        })),
      });
      const last = await queue(call, newEmail(), "Consulta", chief, capped);
      await answers(
        await call(
          "DELETE",
          `/organizations/${capped}/invitations/${last.id}`,
          { cookie: chief.cookie },
        ),
        200,
      );
      await answers(
        await call("POST", `/organizations/${capped}/invitations`, {
          cookie: chief.cookie,
          body: { email: newEmail(), role: "Consulta" },
        }),
        429,
      );
    });
  } finally {
    await db.$disconnect();
    await appDb.$disconnect();
  }
})().catch((error) => {
  require("node:console").error(error);
  process.exitCode = 1;
});
