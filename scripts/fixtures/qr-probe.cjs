if (process.env.FIREGUARD_TEST_ISOLATED !== "1") {
  throw new Error("An explicitly isolated test database is required");
}
// Fail unless the last line is reached: an event loop that empties early would
// otherwise exit as a success.
process.exitCode = 1;
// The QR token of an asset over HTTP and in the database: what a scan finds
// (I-05) and how a new token is made. The API under test connects as the user
// row-level security restricts; the owner prepares and inspects.
const console = require("node:console");
const assert = require("node:assert/strict");
const { Buffer } = require("node:buffer");
const { randomUUID } = require("node:crypto");
const path = require("node:path");
const {
  answers,
  auditOf,
  newMember,
  whileLocked,
  withApp,
  withTrigger,
} = require("./inventory-http.cjs");
const root = process.env.RUNTIME_DIR;
const { createDatabaseClient } = require(path.join(root, "common/database.js"));
const { issueQrToken, readQrToken } = require(
  path.join(root, "modules/inventario/dominio/qr-token.js"),
);

const DECOMMISSIONED = "A decommissioned asset cannot get a new QR";
const FUNCTION = "organization_of_qr_token(text)";

/** All a client sees of an answer, except when it was sent. */
const seen = async (response) => ({
  status: response.status,
  headers: [...response.headers].filter(([name]) => name !== "date"),
  body: Buffer.from(await response.arrayBuffer()).toString("utf8"),
});

/** What the application, running in this process, writes while `use` runs. */
async function written(use) {
  const chunks = [];
  const streams = [process.stdout, process.stderr];
  const writes = streams.map((stream) => stream.write);
  for (const stream of streams)
    stream.write = (chunk, ...rest) => {
      chunks.push(String(chunk));
      return writes[streams.indexOf(stream)].call(stream, chunk, ...rest);
    };
  try {
    await use();
  } finally {
    streams.forEach((stream, index) => (stream.write = writes[index]));
  }
  return chunks.join("");
}

/** Run without a privilege of the API's role, which is given back after. */
async function without(db, privilege, use) {
  await db.$executeRawUnsafe(`REVOKE ${privilege} FROM fireguard_app`);
  try {
    await use();
  } finally {
    await db.$executeRawUnsafe(`GRANT ${privilege} TO fireguard_app`);
  }
}

/**
 * Have the database find the next `times` tokens written already in use, and
 * answer how many were tried.
 */
async function withTakenTokens(db, { token, times }, use) {
  const run = (statement) => db.$executeRawUnsafe(statement);
  // A sequence keeps counting when a transaction is rolled back.
  await run(`CREATE SEQUENCE qr_writes`);
  await run(`GRANT USAGE ON SEQUENCE qr_writes TO fireguard_app`);
  await run(
    `CREATE FUNCTION taken_qr_token() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF nextval('qr_writes') <= ${times} THEN NEW."qrToken" := '${token}'; END IF; RETURN NEW; END $$`,
  );
  await run(
    `CREATE TRIGGER taken_qr_token BEFORE INSERT OR UPDATE ON "Asset" FOR EACH ROW EXECUTE FUNCTION taken_qr_token()`,
  );
  try {
    await use();
    const [{ writes }] = await db.$queryRawUnsafe(
      `SELECT last_value::int AS writes FROM qr_writes`,
    );
    return writes;
  } finally {
    await run(`DROP TRIGGER taken_qr_token ON "Asset"`);
    await run(`DROP FUNCTION taken_qr_token()`);
    await run(`DROP SEQUENCE qr_writes`);
  }
}

(async () => {
  const db = createDatabaseClient(process.env.DATABASE_URL);
  const appDb = createDatabaseClient(process.env.APP_DATABASE_URL);
  try {
    const newOrganization = async (name) => {
      const { id } = await db.organization.create({ data: { name } });
      const named = { organizationId: id, name: "x", nameKey: "x" };
      const category = await db.category.create({
        data: { ...named, group: "MaterialMenor" },
      });
      const place = await db.place.create({ data: named });
      return { id, categoryId: category.id, placeId: place.id };
    };
    const ours = await newOrganization("qr");
    const theirs = await newOrganization("qr-other");
    const member = (role, organizationId = ours.id) =>
      newMember(db, organizationId, role);
    const admin = await member("Administrador");
    const keeper = await member("EncargadoMaterial");
    const operator = await member("Operador");
    const reader = await member("Consulta");
    const stranger = await member("Administrador", theirs.id);
    // Signed in, and no longer a member of anything.
    const former = await member("Administrador");
    await db.user.deleteMany({ where: { accountId: former.id } });

    const rows = async () => ({
      assets: await db.asset.findMany({ orderBy: { id: "asc" } }),
      events: await db.auditEvent.findMany({ orderBy: { id: "asc" } }),
    });
    const nothingChanged = async (use) => {
      const before = await rows();
      await use();
      assert.deepEqual(await rows(), before);
    };

    await withApp(async (call) => {
      /** `route` is what follows `assets`. */
      const send = (
        method,
        route,
        body,
        { who = keeper, organizationId = ours.id, ...options } = {},
      ) =>
        call(method, `/organizations/${organizationId}/assets${route}`, {
          cookie: who?.cookie,
          body,
          ...options,
        });
      const fields = (code, owner = ours) => ({
        code,
        name: "Pitón de 38",
        categoryId: owner.categoryId,
        placeId: owner.placeId,
        state: "OPERATIVO",
      });
      const create = async (code, owner = ours, who = keeper, extra = {}) =>
        (
          await answers(
            await send(
              "POST",
              "",
              { ...fields(code, owner), ...extra },
              { who, organizationId: owner.id },
            ),
            201,
          )
        ).asset;
      /** Both answers that carry a token say it is not to be cached. */
      const uncached = async (response) => {
        const { asset } = await answers(response, 200);
        assert.equal(response.headers.get("cache-control"), "no-store");
        return asset;
      };
      const read = async (asset, who = reader) =>
        uncached(await send("GET", `/${asset.id}`, undefined, { who }));
      // No body, and so no content type.
      const regenerate = (asset, { body, ...options } = {}) =>
        send("POST", `/${asset.id}/qr`, body, options);
      const renew = async (asset, options) =>
        uncached(await regenerate(asset, options));
      const lookup = (token, who = reader) =>
        call("GET", `/qr/${token}`, { cookie: who?.cookie });
      const finds = async (token, asset, who, organizationId = ours.id) =>
        assert.deepEqual(await answers(await lookup(token, who), 200), {
          organizationId,
          assetId: asset.id,
        });

      // S1: a new asset has a token; only the asset read by itself carries it.
      const chosen = issueQrToken();
      const first = await create("QR-1", ours, keeper, { qrToken: chosen });
      assert.equal("qrToken" in first, false);
      const { qrToken: token } = await read(first);
      assert.equal(readQrToken(token), token);
      assert.notEqual(token, chosen, "a client chose the token");
      for (const who of [admin, keeper, operator])
        assert.deepEqual(await read(first, who), { ...first, qrToken: token });
      const second = await create("QR-2");
      const { qrToken: secondToken } = await read(second);
      assert.notEqual(secondToken, token);
      const { assets } = await answers(await send("GET", ""), 200);
      assert.ok(assets.every((asset) => !("qrToken" in asset)));
      // An edit cannot set it, and keeps it.
      await nothingChanged(async () =>
        answers(
          await send("PATCH", `/${first.id}`, { qrToken: chosen }),
          400,
          "Invalid request",
        ),
      );
      const renamed = (
        await answers(
          await send("PATCH", `/${first.id}`, {
            name: "Pitón de 52",
            qrToken: chosen,
          }),
          200,
        )
      ).asset;
      assert.deepEqual(renamed, { ...first, name: "Pitón de 52" });
      assert.equal((await read(first)).qrToken, token);

      // I-05: every role that reads finds the asset by its token.
      for (const who of [admin, keeper, operator, reader])
        await finds(token, first, who);
      assert.equal(
        (await lookup(token)).headers.get("cache-control"),
        "no-store",
      );
      const foreign = await create("QR-1", theirs, stranger);
      const foreignToken = (
        await answers(
          await send("GET", `/${foreign.id}`, undefined, {
            who: stranger,
            organizationId: theirs.id,
          }),
          200,
        )
      ).asset.qrToken;
      await finds(foreignToken, foreign, stranger, theirs.id);

      // S2: whatever is not theirs to find answers the same, byte for byte.
      const unknown = await seen(await lookup(issueQrToken()));
      assert.equal(unknown.status, 404);
      assert.deepEqual(JSON.parse(unknown.body), {
        message: "Not Found",
        statusCode: 404,
      });
      const isNotFound = async (value, who, what) =>
        assert.deepEqual(await seen(await lookup(value, who)), unknown, what);
      const malformed = [
        "nope",
        token.slice(0, -1),
        `${token}A`,
        `${token}%3D`,
        `${token.slice(0, -1)}B`,
        "%00",
        encodeURIComponent(`${token.slice(0, -1)}\n`),
        "x".repeat(2000),
      ];
      await nothingChanged(async () => {
        await isNotFound(token, stranger, "a member of another organization");
        await isNotFound(token, former, "someone who is no member");
        await isNotFound(foreignToken, reader, "another organization's token");
        for (const value of malformed)
          await isNotFound(value, reader, `a malformed token: ${value}`);
        // A path that cannot be decoded is the client's error, as elsewhere.
        assert.equal((await lookup("%E0%A4%A")).status, 400);
      });

      // No session, whatever the token.
      for (const value of [token, issueQrToken(), "nope"])
        for (const cookie of [
          undefined,
          "session=nope",
          `session=${"A".repeat(43)}`,
        ])
          await answers(await lookup(value, { cookie }), 403);

      // A lookup that cannot be made is not 403, which reads as signed out. A
      // malformed token is answered without asking the database.
      await without(db, `EXECUTE ON FUNCTION ${FUNCTION}`, async () => {
        for (const value of malformed)
          await isNotFound(value, reader, `without the database: ${value}`);
        // The log tells which failure it was, without the token.
        const logged = await written(async () =>
          answers(await lookup(token), 503),
        );
        assert.match(logged, /QR lookup failed: \w+ P2010 42501/);
        assert.ok(!logged.includes(token), "The token was logged");
      });
      // The membership, and the session.
      for (const privilege of [`SELECT ON "User"`, `SELECT ON "Session"`])
        await without(db, privilege, async () =>
          answers(await lookup(token), 503),
        );
      await finds(token, first, reader);

      // Making a new one needs `inventory:manage` and a trusted origin.
      await nothingChanged(async () => {
        for (const who of [operator, reader, null])
          await answers(await regenerate(first, { who }), 403);
        for (const origin of [null, "https://evil.example.test"])
          await answers(await regenerate(first, { origin }), 403);
        await answers(await regenerate(first, { who: stranger }), 404);
        await answers(
          await regenerate(first, {
            who: stranger,
            organizationId: theirs.id,
          }),
          404,
        );
        await answers(await regenerate(foreign), 404);
        for (const id of [randomUUID(), "nope", "%00"])
          await answers(await regenerate({ id }), 404);
      });

      // S3: the new token works and the old one stops at once.
      const answered = await renew(first);
      const { qrToken: renewed } = answered;
      assert.equal(readQrToken(renewed), renewed);
      assert.notEqual(renewed, token);
      assert.deepEqual(answered, { ...renamed, qrToken: renewed });
      assert.deepEqual(await read(first), answered);
      await isNotFound(token, reader, "a replaced token");
      await finds(renewed, first, reader);
      // Another administrator or keeper too; a body is ignored.
      const { qrToken: latest } = await renew(first, {
        who: admin,
        body: { qrToken: token },
      });
      assert.ok(![token, renewed].includes(latest));
      await isNotFound(renewed, reader, "a token replaced twice");
      const event = (actor) => ({
        organizationId: ours.id,
        actorAccountId: actor.id,
        action: "asset.qr_regenerated",
        entityType: "Asset",
        before: null,
        after: null,
      });
      assert.deepEqual(
        (await auditOf(db, first.id)).filter(
          ({ action }) => action === "asset.qr_regenerated",
        ),
        [event(keeper), event(admin)],
      );

      // Several at once each answer a token of their own, and only the one
      // stored last finds the asset.
      const several = await Promise.all(
        Array.from({ length: 8 }, () => renew(first)),
      );
      const issued = several.map(({ qrToken }) => qrToken);
      assert.equal(new Set(issued).size, issued.length);
      const { qrToken: current } = await read(first);
      assert.ok(issued.includes(current));
      for (const overtaken of issued.filter((value) => value !== current))
        await isNotFound(overtaken, reader, "a token overtaken at once");
      await finds(current, first, reader);
      assert.equal(
        (await auditOf(db, first.id)).filter(
          ({ action }) => action === "asset.qr_regenerated",
        ).length,
        2 + issued.length,
      );

      // The role is checked again once the organization is locked.
      const demoted = await member("EncargadoMaterial");
      await nothingChanged(async () =>
        answers(
          await whileLocked(
            db,
            ours.id,
            (tx) =>
              tx.user.updateMany({
                where: { organizationId: ours.id, accountId: demoted.id },
                data: { role: "Consulta" },
              }),
            () => regenerate(first, { who: demoted }),
          ),
          403,
        ),
      );
      // The token and its record are written together or not at all.
      await withTrigger(
        db,
        { table: "AuditEvent", body: "RAISE EXCEPTION 'probe';" },
        () =>
          nothingChanged(async () =>
            assert.equal((await regenerate(first)).status, 500),
          ),
      );

      // A token already taken is tried once more with another.
      const events = async () => (await auditOf(db, first.id)).length;
      const recorded = await events();
      let kept;
      assert.equal(
        await withTakenTokens(
          db,
          { token: foreignToken, times: 1 },
          async () => {
            kept = (await renew(first)).qrToken;
          },
        ),
        2,
      );
      assert.ok(![latest, foreignToken].includes(kept));
      assert.equal(await events(), recorded + 1);
      await finds(kept, first, reader);
      assert.equal(
        await withTakenTokens(db, { token: foreignToken, times: 1 }, () =>
          create("QR-3"),
        ),
        2,
      );
      assert.equal(
        await withTakenTokens(db, { token: foreignToken, times: 2 }, () =>
          nothingChanged(async () =>
            assert.equal((await regenerate(first)).status, 500),
          ),
        ),
        2,
      );
      await finds(foreignToken, foreign, stranger, theirs.id);

      // DE_BAJA: its label still opens it, but it gets no new one.
      await db.asset.update({
        where: { id: second.id },
        data: {
          state: "DE_BAJA",
          decommissionedOn: new Date("2026-01-01T00:00:00.000Z"),
          decommissionReason: "Retired",
        },
      });
      await nothingChanged(async () =>
        answers(await regenerate(second), 409, DECOMMISSIONED),
      );
      await finds(secondToken, second, reader);

      // A deleted asset is gone for its label as well. Not the one above: once
      // DE_BAJA, an asset is not deleted.
      const gone = await create("QR-DEL");
      const { qrToken: goneToken } = await read(gone);
      await db.asset.update({
        where: { id: gone.id },
        data: { deletedAt: new Date() },
      });
      await nothingChanged(async () => {
        await isNotFound(goneToken, reader, "a deleted asset");
        await answers(await regenerate(gone), 404);
      });

      // No record of any organization holds a token.
      const audit = JSON.stringify(await db.auditEvent.findMany());
      for (const { qrToken } of await db.asset.findMany())
        assert.ok(!audit.includes(qrToken), "the audit holds a token");
      for (const used of [token, renewed, latest, chosen])
        assert.ok(!audit.includes(used), "the audit holds a token");

      // The function that crosses organizations is as closed as the others,
      // and tells the API's user only whose a live token is.
      const declared = async (name) =>
        db.$queryRawUnsafe(
          `SELECT p.prosecdef AS definer, p.proconfig AS settings,
                  p.provolatile::text AS volatility,
                  ARRAY(SELECT a.grantee::regrole::text
                        FROM aclexplode(p.proacl) a ORDER BY 1) AS grantees
           FROM pg_proc p WHERE p.oid = '${name}'::regprocedure`,
        );
      assert.deepEqual(
        await declared(FUNCTION),
        await declared("organization_of_invitation_token(text)"),
      );
      const organizationOf = async (client, value) =>
        (
          await client.$queryRaw`
            SELECT organization_of_qr_token(${value}) AS found
          `
        )[0].found;
      assert.equal(await organizationOf(appDb, kept), ours.id);
      for (const value of [token, issueQrToken(), goneToken])
        assert.equal(await organizationOf(appDb, value), null);
      // A temporary table of the caller does not stand in for the assets.
      await appDb.$transaction(async (tx) => {
        const fake = issueQrToken();
        await tx.$executeRawUnsafe(
          `CREATE TEMP TABLE "Asset" ("organizationId" uuid, "qrToken" text, "deletedAt" timestamp) ON COMMIT DROP`,
        );
        await tx.$executeRawUnsafe(
          `INSERT INTO pg_temp."Asset" VALUES (gen_random_uuid(), '${fake}', NULL)`,
        );
        assert.equal(await organizationOf(tx, fake), null);
      });
    });
    console.log("PASS qr codes");
    process.exitCode = 0;
  } finally {
    await Promise.all([db.$disconnect(), appDb.$disconnect()]);
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
