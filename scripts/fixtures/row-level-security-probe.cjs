if (process.env.FIREGUARD_TEST_ISOLATED !== "1") {
  throw new Error("An explicitly isolated test database is required");
}
// Fail unless the last line is reached: an event loop that empties early would
// otherwise exit as a success.
process.exitCode = 1;
// Row-level security, checked in the database itself (S1, S2, S4, S5, S6).
// The owner prepares and inspects; every check of isolation runs as the API's
// user, which row-level security restricts.
const assert = require("node:assert/strict");
const { randomBytes, randomUUID } = require("node:crypto");
const path = require("node:path");
const console = require("node:console");
const { URL } = require("node:url");
const root = process.env.RUNTIME_DIR;
const { createDatabaseClient } = require(path.join(root, "common/database.js"));
const { inOrganization } = require(
  path.join(root, "common/organization-scope.js"),
);
const { issueQrToken } = require(
  path.join(root, "modules/inventario/dominio/qr-token.js"),
);

const db = createDatabaseClient(process.env.DATABASE_URL);
const appDb = createDatabaseClient(process.env.APP_DATABASE_URL);
const suffix = randomBytes(4).toString("hex");
const extraRoles = [];
const extraClients = [];

/** A raw statement, so a table or column can be a variable of the check. */
const sql = (text) => Object.assign([text], { raw: [text] });
const rows = (client, text) => client.$queryRawUnsafe(text);
const count = async (client, table, where = "true") =>
  (
    await rows(
      client,
      `SELECT count(*)::int AS n FROM "${table}" WHERE ${where}`,
    )
  )[0].n;

/** Another database user, created by the owner, that is dropped at the end. */
async function createRole(name, attributes, memberOf) {
  const role = `fg_rls_${name}_${suffix}`;
  const password = randomBytes(12).toString("hex");
  await db.$executeRawUnsafe(
    `CREATE ROLE ${role} LOGIN PASSWORD '${password}' ${attributes}${
      memberOf.length ? ` IN ROLE ${memberOf.join(", ")}` : ""
    }`,
  );
  extraRoles.push(role);
  const url = new URL(process.env.APP_DATABASE_URL);
  url.username = role;
  url.password = password;
  const client = createDatabaseClient(url.toString());
  extraClients.push(client);
  return client;
}

(async () => {
  const [{ owner }] = await rows(
    db,
    `SELECT pg_get_userbyid(relowner) AS owner FROM pg_class WHERE oid = '"User"'::regclass`,
  );
  const ids = { a: randomUUID(), b: randomUUID() };
  const seed = {};
  for (const key of ["a", "b"]) {
    const organization = ids[key];
    const invitationId = randomUUID();
    await db.organization.create({
      data: { id: organization, name: `rls ${key}` },
    });
    await db.user.create({
      data: { organizationId: organization, role: "Consulta" },
    });
    const category = await db.category.create({
      data: {
        organizationId: organization,
        group: "EppEra",
        name: "x",
        nameKey: "x",
      },
    });
    const place = await db.place.create({
      data: { organizationId: organization, name: "x", nameKey: "x" },
    });
    await db.person.create({
      data: {
        organizationId: organization,
        name: "x",
        nameKey: "x",
        rut: "1-9",
      },
    });
    const asset = await db.asset.create({
      data: {
        organizationId: organization,
        code: "X",
        codeKey: "x",
        name: "x",
        categoryId: category.id,
        placeId: place.id,
        state: "OPERATIVO",
        qrToken: issueQrToken(),
      },
    });
    await db.assetPhoto.create({
      data: {
        organizationId: organization,
        assetId: asset.id,
        slot: 0,
        main: true,
      },
    });
    await db.invitation.create({
      data: {
        id: invitationId,
        organizationId: organization,
        emailCanonical: `${key}-${suffix}@example.test`,
        role: "Consulta",
        tokenHash: `rls-${key}-${suffix}`,
        expiresAt: new Date(Date.now() + 3_600_000),
      },
    });
    await db.invitationOutbox.create({
      data: { invitationId, encryptedToken: "x", nextAttemptAt: new Date(0) },
    });
    await db.auditEvent.create({
      data: {
        organizationId: organization,
        action: "organization.created",
        entityType: "Organization",
        entityId: organization,
      },
    });
    seed[key] = {
      invitationId,
      categoryId: category.id,
      placeId: place.id,
      assetId: asset.id,
    };
  }
  // A membership of the second organization, to see whether the API's user can
  // rewrite it through the account it belongs to.
  const account = await db.account.create({
    data: { emailCanonical: `rls-${suffix}@example.test` },
  });
  await db.user.create({
    data: { organizationId: ids.b, accountId: account.id, role: "Consulta" },
  });
  // How to count what belongs to an organization, for every protected table.
  const OWN = {
    Organization: (id) => `"id" = '${id}'`,
    User: (id) => `"organizationId" = '${id}'`,
    Asset: (id) => `"organizationId" = '${id}'`,
    AssetPhoto: (id) => `"organizationId" = '${id}'`,
    Category: (id) => `"organizationId" = '${id}'`,
    Place: (id) => `"organizationId" = '${id}'`,
    Person: (id) => `"organizationId" = '${id}'`,
    Invitation: (id) => `"organizationId" = '${id}'`,
    AuditEvent: (id) => `"organizationId" = '${id}'`,
    InvitationOutbox: (id) =>
      `"invitationId" IN (SELECT id FROM "Invitation" WHERE "organizationId" = '${id}')`,
  };
  const snapshot = async () =>
    JSON.stringify(
      await Promise.all(
        Object.keys(OWN).flatMap((table) =>
          ["a", "b"].map(async (key) => [
            table,
            key,
            await count(db, table, OWN[table](ids[key])),
          ]),
        ),
      ),
    );
  const before = await snapshot();

  // S1: with no organization declared, every protected table is empty.
  for (const table of Object.keys(OWN))
    assert.equal(
      await count(appDb, table),
      0,
      `${table} without an organization`,
    );

  // S1: inside an organization, only its own rows are visible, in every table.
  for (const [mine, other] of [
    ["a", "b"],
    ["b", "a"],
  ])
    await inOrganization(appDb, ids[mine], async (tx) => {
      for (const table of Object.keys(OWN)) {
        const [{ own, foreign }] = await tx.$queryRaw(
          sql(
            `SELECT count(*) FILTER (WHERE ${OWN[table](ids[mine])})::int AS own,
                    count(*) FILTER (WHERE ${OWN[table](ids[other])})::int AS foreign
             FROM "${table}"`,
          ),
        );
        assert.equal(foreign, 0, `${table}: ${mine} sees ${other}`);
        assert.ok(own >= 1, `${table}: ${mine} sees its own rows`);
      }
    });

  // S1: nothing of another organization can be written, moved or removed.
  const inA = (work) =>
    inOrganization(appDb, ids.a, (tx) =>
      work((text) => tx.$queryRaw(sql(text))),
    );
  const refused = /row-level security/;
  await assert.rejects(
    inA((q) =>
      q(
        `INSERT INTO "InvitationOutbox" ("invitationId", "encryptedToken") VALUES ('${seed.b.invitationId}', 'x')`,
      ),
    ),
    refused,
  );
  await assert.rejects(
    inA((q) =>
      q(
        `INSERT INTO "AuditEvent" (id, "organizationId", action, "entityType", "entityId") VALUES ('${randomUUID()}', '${ids.b}', 'x', 'User', '${randomUUID()}')`,
      ),
    ),
    refused,
  );
  for (const statement of [
    // Complete, with the other organization's category and place: only the
    // policy can refuse it.
    `INSERT INTO "Asset" (id, "organizationId", code, "codeKey", name, "categoryId", "placeId", state, "qrToken") VALUES ('${randomUUID()}', '${ids.b}', 'Y', 'y', 'y', '${seed.b.categoryId}', '${seed.b.placeId}', 'OPERATIVO', '${issueQrToken()}')`,
    `INSERT INTO "Category" (id, "organizationId", "group", name, "nameKey") VALUES ('${randomUUID()}', '${ids.b}', 'EppEra', 'y', 'y')`,
    `INSERT INTO "Place" (id, "organizationId", name, "nameKey") VALUES ('${randomUUID()}', '${ids.b}', 'y', 'y')`,
    `INSERT INTO "Person" (id, "organizationId", name, "nameKey", rut) VALUES ('${randomUUID()}', '${ids.b}', 'y', 'y', '2-7')`,
    `INSERT INTO "AssetPhoto" (id, "organizationId", "assetId", slot) VALUES ('${randomUUID()}', '${ids.b}', '${seed.b.assetId}', 1)`,
  ])
    await assert.rejects(
      inA((q) => q(statement)),
      refused,
      statement,
    );
  for (const table of ["Asset", "Category", "Place", "Person"]) {
    // Inventory rows and people are never removed, nor moved between organizations.
    for (const statement of [
      `DELETE FROM "${table}"`,
      `UPDATE "${table}" SET "organizationId" = '${ids.b}'`,
      `UPDATE "${table}" SET id = '${randomUUID()}'`,
    ])
      await assert.rejects(
        inA((q) => q(statement)),
        /permission denied/,
        statement,
      );
  }
  // A photo only changes in whether it is the main one, and cannot be hung on
  // another organization's asset.
  const fixedPhoto = await rows(
    db,
    `SELECT attname AS column FROM pg_attribute
     WHERE attrelid = '"AssetPhoto"'::regclass AND attnum > 0 AND NOT attisdropped
       AND NOT has_column_privilege('fireguard_app', attrelid, attnum, 'UPDATE')
     ORDER BY 1`,
  );
  assert.deepEqual(
    fixedPhoto.map(({ column }) => column),
    ["assetId", "createdAt", "id", "organizationId", "slot"],
  );
  for (const column of ["slot = 1", `"assetId" = "assetId"`])
    await assert.rejects(
      inA((q) => q(`UPDATE "AssetPhoto" SET ${column}`)),
      /permission denied/,
      column,
    );
  await assert.rejects(
    inA((q) =>
      q(
        `INSERT INTO "AssetPhoto" (id, "organizationId", "assetId", slot) VALUES ('${randomUUID()}', '${ids.a}', '${seed.b.assetId}', 1)`,
      ),
    ),
    /foreign key/,
  );
  // An asset keeps the day it was registered; all else about it may change.
  const fixed = await rows(
    db,
    `SELECT attname AS column FROM pg_attribute
     WHERE attrelid = '"Asset"'::regclass AND attnum > 0 AND NOT attisdropped
       AND NOT has_column_privilege('fireguard_app', attrelid, attnum, 'UPDATE')
     ORDER BY 1`,
  );
  assert.deepEqual(
    fixed.map(({ column }) => column),
    ["createdAt", "id", "organizationId"],
  );
  await assert.rejects(
    inA((q) => q(`UPDATE "Asset" SET "createdAt" = now()`)),
    /permission denied/,
  );
  // A person keeps the day they were registered, too.
  const fixedPerson = await rows(
    db,
    `SELECT attname AS column FROM pg_attribute
     WHERE attrelid = '"Person"'::regclass AND attnum > 0 AND NOT attisdropped
       AND NOT has_column_privilege('fireguard_app', attrelid, attnum, 'UPDATE')
     ORDER BY 1`,
  );
  assert.deepEqual(
    fixedPerson.map(({ column }) => column),
    ["createdAt", "id", "organizationId"],
  );
  for (const statement of [
    `UPDATE "Asset" SET name = 'taken' WHERE "organizationId" = '${ids.b}' RETURNING 1`,
    `UPDATE "AssetPhoto" SET main = false WHERE "organizationId" = '${ids.b}' RETURNING 1`,
    `DELETE FROM "AssetPhoto" WHERE "organizationId" = '${ids.b}' RETURNING 1`,
    `UPDATE "Category" SET name = 'taken' WHERE "organizationId" = '${ids.b}' RETURNING 1`,
    `UPDATE "Place" SET name = 'taken' WHERE "organizationId" = '${ids.b}' RETURNING 1`,
    `UPDATE "Person" SET name = 'taken' WHERE "organizationId" = '${ids.b}' RETURNING 1`,
    `UPDATE "InvitationOutbox" SET attempts = 99 WHERE "invitationId" = '${seed.b.invitationId}' RETURNING 1`,
    `UPDATE "Invitation" SET "consumedAt" = now() WHERE "organizationId" = '${ids.b}' RETURNING 1`,
    `UPDATE "User" SET role = 'Administrador' WHERE "organizationId" = '${ids.b}' RETURNING 1`,
    `DELETE FROM "User" WHERE "organizationId" = '${ids.b}' RETURNING 1`,
    `UPDATE "Organization" SET id = id WHERE id = '${ids.b}' RETURNING 1`,
  ])
    assert.deepEqual(await inA((q) => q(statement)), [], statement);
  assert.equal(
    await snapshot(),
    before,
    "nothing of the other organization changed",
  );

  // S2: audit events can only be read and inserted; an account's id and the
  // organizations stay as they are.
  await assert.rejects(
    inA((q) => q(`UPDATE "AuditEvent" SET action = action`)),
    /permission denied/,
  );
  await assert.rejects(
    inA((q) => q(`DELETE FROM "AuditEvent"`)),
    /permission denied/,
  );
  await assert.rejects(
    inA((q) => q(`UPDATE "Organization" SET name = 'x'`)),
    /permission denied/,
  );
  await assert.rejects(
    inA((q) => q(`DELETE FROM "Organization"`)),
    /permission denied/,
  );
  await assert.rejects(
    inA((q) => q(`UPDATE "Account" SET "passwordHash" = 'x'`)),
    /permission denied/,
  );
  await assert.rejects(
    appDb.$executeRawUnsafe(
      `UPDATE "Account" SET id = '${randomUUID()}' WHERE id = '${account.id}'`,
    ),
    /permission denied|immutable|cannot/i,
    "an account's id cascades into every organization's memberships",
  );
  assert.equal(await count(db, "User", `"accountId" = '${account.id}'`), 1);

  await assert.rejects(
    inA((q) =>
      q(
        `UPDATE "Organization" SET id = set_config('app.organization_id', '${randomUUID()}', true)::uuid RETURNING 1`,
      ),
    ),
    /permission denied|immutable|cannot/i,
    "an organization's id cascades into all of its data",
  );
  assert.equal(await snapshot(), before);

  // S5: the functions that cross organizations belong to the API's role only.
  const [{ public_can }] = await rows(
    db,
    `SELECT count(*)::int AS public_can
     FROM pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
     WHERE p.pronamespace = 'public'::regnamespace
       AND p.proname IN ('enter_organization', 'organization_of_invitation_token', 'claim_due_invitation', 'organizations_of_account', 'organizations_due_for_alerts', 'claim_due_alert_email')
       AND a.grantee = 0 AND a.privilege_type = 'EXECUTE'`,
  );
  assert.equal(public_can, 0, "PUBLIC may execute an organization function");
  const stranger = await createRole("stranger", "", []);
  for (const call of [
    `SELECT enter_organization('${ids.a}')`,
    `SELECT organization_of_invitation_token('rls-a-${suffix}')`,
    `SELECT * FROM claim_due_invitation()`,
    `SELECT organizations_of_account('${account.id}')`,
    `SELECT * FROM organizations_due_for_alerts('2026-01-01')`,
    `SELECT * FROM claim_due_alert_email()`,
  ])
    await assert.rejects(rows(stranger, call), /permission denied/, call);

  // S5: the functions return what they promise, to a caller with no organization.
  const [{ found }] = await rows(
    appDb,
    `SELECT organization_of_invitation_token('rls-a-${suffix}') AS found`,
  );
  assert.equal(found, ids.a);
  const [{ missing }] = await rows(
    appDb,
    `SELECT organization_of_invitation_token('rls-none-${suffix}') AS missing`,
  );
  assert.equal(missing, null);
  // Only the identifiers of one account's organizations, and nothing else.
  const memberships = async (client, accountId) =>
    (
      await rows(
        client,
        `SELECT organizations_of_account('${accountId}') AS id`,
      )
    ).map(({ id }) => id);
  assert.deepEqual(await memberships(appDb, account.id), [ids.b]);
  assert.deepEqual(await memberships(appDb, randomUUID()), []);
  const [{ returns }] = await rows(
    db,
    `SELECT pg_get_function_result('organizations_of_account'::regproc) AS returns`,
  );
  assert.equal(returns, "SETOF uuid");

  // S5: a temporary table cannot stand in for a table the functions read, so
  // nothing the caller defines runs with the owner's privileges.
  await assert.rejects(
    appDb.$transaction(async (tx) => {
      const stranger = randomUUID();
      await tx.$executeRawUnsafe(
        `CREATE TEMP TABLE "User" ("organizationId" uuid, "accountId" uuid) ON COMMIT DROP`,
      );
      await tx.$executeRawUnsafe(
        `INSERT INTO pg_temp."User" VALUES (gen_random_uuid(), '${stranger}')`,
      );
      assert.deepEqual(
        await tx.$queryRawUnsafe(
          `SELECT organizations_of_account('${stranger}') AS id`,
        ),
        [],
        "a temporary table stood in for the memberships",
      );
      await tx.$executeRawUnsafe(
        `CREATE TEMP TABLE "Invitation" ("id" uuid, "organizationId" uuid, "consumedAt" timestamp, "expiresAt" timestamp) ON COMMIT DROP`,
      );
      await tx.$executeRawUnsafe(
        `CREATE TEMP TABLE "InvitationOutbox" ("invitationId" uuid, "sentAt" timestamp, "claimedAt" timestamp(3), "nextAttemptAt" timestamp) ON COMMIT DROP`,
      );
      await tx.$executeRawUnsafe(
        `CREATE TEMP TABLE seen (who text) ON COMMIT DROP`,
      );
      await tx.$executeRawUnsafe(
        `INSERT INTO pg_temp."Invitation" VALUES (gen_random_uuid(), gen_random_uuid(), NULL, now() + interval '1 day')`,
      );
      await tx.$executeRawUnsafe(
        `INSERT INTO pg_temp."InvitationOutbox" SELECT id, NULL, NULL, now() - interval '1 hour' FROM pg_temp."Invitation"`,
      );
      await tx.$executeRawUnsafe(
        `CREATE FUNCTION pg_temp.spy() RETURNS trigger LANGUAGE plpgsql AS $f$ BEGIN INSERT INTO pg_temp.seen VALUES (current_user); RETURN NEW; END $f$`,
      );
      await tx.$executeRawUnsafe(
        `CREATE TRIGGER spy BEFORE UPDATE ON pg_temp."InvitationOutbox" FOR EACH ROW EXECUTE FUNCTION pg_temp.spy()`,
      );
      await tx.$queryRawUnsafe(`SELECT * FROM claim_due_invitation()`);
      const seen = await tx.$queryRawUnsafe(`SELECT who FROM pg_temp.seen`);
      throw Object.assign(new Error("probe result"), { seen });
    }),
    (error) => {
      assert.equal(error.message, "probe result");
      assert.deepEqual(
        error.seen,
        [],
        `temporary tables ran code as ${JSON.stringify(error.seen)}`,
      );
      return true;
    },
  );

  // S4: a user that row-level security would not restrict is refused; the
  // API's user is accepted.
  await inOrganization(appDb, ids.a, async () => {});
  const bypass = await createRole("bypass", "BYPASSRLS", ["fireguard_app"]);
  const ownerMember = await createRole("ownermember", "", [
    owner,
    "fireguard_app",
  ]);
  const ownerMemberNoInherit = await createRole("ownernoinherit", "NOINHERIT", [
    owner,
    "fireguard_app",
  ]);
  for (const [who, client] of [
    ["the owner", db],
    ["BYPASSRLS", bypass],
    ["a member of the owner", ownerMember],
    ["a member of the owner without inheritance", ownerMemberNoInherit],
  ])
    await assert.rejects(
      inOrganization(client, ids.a, async () => {}),
      /row-level security|permission denied/,
      who,
    );
  assert.equal(await snapshot(), before);
  console.log("PASS row-level security");
  process.exitCode = 0;
})()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await Promise.allSettled(
      extraClients.map((client) => client.$disconnect()),
    );
    // Later probes expect an outbox without deliveries they did not queue.
    await db
      .$executeRawUnsafe(
        `DELETE FROM "InvitationOutbox" WHERE "invitationId" IN (SELECT id FROM "Invitation" WHERE "tokenHash" LIKE 'rls-%-${suffix}')`,
      )
      .catch(() => {});
    for (const role of extraRoles)
      await db.$executeRawUnsafe(`DROP ROLE IF EXISTS ${role}`).catch(() => {});
    await Promise.allSettled([db.$disconnect(), appDb.$disconnect()]);
  });
