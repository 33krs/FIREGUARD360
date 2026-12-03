if (process.env.FIREGUARD_TEST_ISOLATED !== "1") {
  throw new Error("An explicitly isolated test database is required");
}
// Fail unless the last line is reached: an event loop that empties early would
// otherwise exit as a success.
process.exitCode = 1;
// The photos of an asset over HTTP, against the database and the S3 server:
// what is stored, who may see and change it, the limit of five, what a retired
// or deleted asset refuses, and that a change that fails leaves neither a row
// nor an object.
const assert = require("node:assert/strict");
const { Buffer } = require("node:buffer");
const console = require("node:console");
const { randomUUID } = require("node:crypto");
const { createRequire } = require("node:module");
const path = require("node:path");
const { URL } = require("node:url");
const {
  answers,
  auditOf,
  newMember,
  whileLocked,
  withApp,
  withTrigger,
} = require("./inventory-http.cjs");

const root = process.env.RUNTIME_DIR;
const fromApi = createRequire(path.join(root, "package.json"));
const sharp = fromApi("sharp");
const { S3Client, ListObjectsV2Command } = fromApi("@aws-sdk/client-s3");
const { createDatabaseClient } = require(path.join(root, "common/database.js"));

const RETIRED = "A decommissioned asset cannot be edited";
const FULL = "An asset can have at most 5 photos";
const BOUNDARY = "probe-boundary";
const MULTIPART = `multipart/form-data; boundary=${BOUNDARY}`;

/** A form with these files, each `[field, bytes]`. */
const form = (...files) =>
  Buffer.concat([
    ...files.flatMap(([field, bytes]) => [
      Buffer.from(
        `--${BOUNDARY}\r\nContent-Disposition: form-data; name="${field}"; filename="a.jpg"\r\nContent-Type: image/jpeg\r\n\r\n`,
      ),
      bytes,
      Buffer.from("\r\n"),
    ]),
    Buffer.from(`--${BOUNDARY}--\r\n`),
  ]);

const image = (width, height, background = "#369") =>
  sharp({ create: { width, height, channels: 3, background } });

const s3 = new S3Client({
  endpoint: process.env.S3_ENDPOINT,
  region: "us-east-1",
  forcePathStyle: true,
  credentials: {
    accessKeyId: process.env.S3_ACCESS_KEY_ID,
    secretAccessKey: process.env.S3_SECRET_ACCESS_KEY,
  },
});

/** The keys the bucket holds under a prefix, whatever the rows say. */
const objects = async (prefix) => {
  const listed = await s3.send(
    new ListObjectsV2Command({
      Bucket: process.env.S3_BUCKET,
      Prefix: prefix,
    }),
  );
  return (listed.Contents ?? []).map(({ Key }) => Key).sort();
};

const download = async (url) => {
  const response = await globalThis.fetch(url, {
    signal: globalThis.AbortSignal.timeout(10_000),
  });
  return {
    status: response.status,
    type: response.headers.get("content-type"),
    body: Buffer.from(await response.arrayBuffer()),
  };
};

(async () => {
  const db = createDatabaseClient(process.env.DATABASE_URL);
  try {
    const newOrganization = async (name) => {
      const { id } = await db.organization.create({ data: { name } });
      const added = async (table, data) =>
        (await db[table].create({ data: { organizationId: id, ...data } })).id;
      return {
        id,
        category: await added("category", {
          group: "MaterialMayor",
          name: "carro",
          nameKey: "carro",
        }),
        place: await added("place", { name: "bodega", nameKey: "bodega" }),
      };
    };
    const ours = await newOrganization("photos");
    const theirs = await newOrganization("photos-other");
    const organization = ours.id;
    const keeper = await newMember(db, organization, "EncargadoMaterial");
    const admin = await newMember(db, organization, "Administrador");
    const reader = await newMember(db, organization, "Consulta");
    const theirKeeper = await newMember(db, theirs.id, "EncargadoMaterial");

    // A photo as a phone makes it: on its side, with the owner and the place.
    const phone = await image(2000, 1200)
      .jpeg()
      .withMetadata({ orientation: 6 })
      .withExif({
        IFD0: { Copyright: "SECRET-OWNER" },
        IFD3: { GPSMapDatum: "SECRET-DATUM", GPSLatitudeRef: "S" },
      })
      .toBuffer();
    assert.ok(phone.includes("SECRET-OWNER"));
    assert.ok(phone.includes("SECRET-DATUM"));
    const png = await image(40, 30).png().toBuffer();
    const webp = await image(30, 40).webp().toBuffer();

    const calls = (call) => {
      const route = (assetId, rest = "", id = organization) =>
        `/organizations/${id}/assets/${assetId}/photos${rest}`;
      return {
        list: (assetId, who = reader, id) =>
          call("GET", route(assetId, "", id), {
            cookie: who?.cookie,
            origin: null,
          }),
        upload: (
          assetId,
          bytes = png,
          {
            who = keeper,
            id,
            origin,
            raw = form(["photo", bytes]),
            type = MULTIPART,
          } = {},
        ) =>
          call("POST", route(assetId, "", id), {
            cookie: who?.cookie,
            origin,
            raw,
            type,
          }),
        choose: (assetId, photoId, { who = keeper, id, origin } = {}) =>
          call("POST", route(assetId, `/${photoId}/main`, id), {
            cookie: who?.cookie,
            origin,
          }),
        remove: (assetId, photoId, { who = keeper, id, origin } = {}) =>
          call("DELETE", route(assetId, `/${photoId}`, id), {
            cookie: who?.cookie,
            origin,
          }),
        asset: async (code, who = keeper, own = ours) =>
          (
            await answers(
              await call("POST", `/organizations/${own.id}/assets`, {
                cookie: who.cookie,
                body: {
                  code,
                  name: `Activo ${code}`,
                  state: "OPERATIVO",
                  categoryId: own.category,
                  placeId: own.place,
                },
              }),
              201,
            )
          ).asset.id,
      };
    };

    const prefix = (assetId) =>
      `organizations/${organization}/assets/${assetId}/`;
    const key = (assetId, photoId) => `${prefix(assetId)}${photoId}.webp`;
    const rows = (assetId) =>
      db.assetPhoto.findMany({
        where: { assetId },
        orderBy: { slot: "asc" },
      });
    const marks = async (assetId) =>
      (await rows(assetId)).map(({ id, slot, main }) => [id, slot, main]);
    const recorded = async (assetId) =>
      (await auditOf(db, assetId)).filter(({ action }) =>
        action.includes("photo"),
      );
    const event = (assetId, action, before, after, who = keeper) => ({
      organizationId: organization,
      actorAccountId: who.id,
      action,
      entityType: "Asset",
      before,
      after,
    });
    const state = async (assetId) => ({
      rows: await rows(assetId),
      objects: await objects(prefix(assetId)),
      audit: await recorded(assetId),
    });
    const unchanged = async (assetId, use) => {
      const before = await state(assetId);
      await use();
      assert.deepEqual(await state(assetId), before);
    };
    const refused = (assetId, request, status, message) =>
      unchanged(assetId, async () => answers(await request(), status, message));
    /** Every row has its object and every object its row. */
    const matched = async (assetId) =>
      assert.deepEqual(
        await objects(prefix(assetId)),
        (await rows(assetId)).map(({ id }) => key(assetId, id)).sort(),
      );

    await withApp(async (call) => {
      const { list, upload, choose, remove, asset } = calls(call);
      const added = async (assetId, bytes, options) =>
        (await answers(await upload(assetId, bytes, options), 201)).photo;

      // --- What is stored is the cleaned image, under a key of identifiers.
      const one = await asset("P-1");
      const none = await list(one);
      assert.equal(none.headers.get("cache-control"), "no-store");
      assert.deepEqual(await answers(none, 200), { photos: [] });

      const sent = await upload(one, phone);
      assert.equal(sent.headers.get("cache-control"), "no-store");
      const { photo: first } = await answers(sent, 201);
      assert.deepEqual(Object.keys(first).sort(), ["id", "main", "url"]);
      assert.equal(first.main, true);
      const [row] = await rows(one);
      assert.deepEqual(
        [row.id, row.organizationId, row.assetId, row.slot, row.main],
        [first.id, organization, one, 0, true],
      );
      await matched(one);
      assert.ok(
        new URL(first.url).pathname.endsWith(key(one, first.id)),
        first.url,
      );
      // The address is signed and short-lived; without its signature, nothing.
      const signed = new URL(first.url);
      assert.equal(signed.searchParams.get("X-Amz-Expires"), "300");
      assert.equal(
        (await download(`${signed.origin}${signed.pathname}`)).status,
        403,
      );
      const shown = await download(first.url);
      assert.equal(shown.status, 200);
      assert.equal(shown.type, "image/webp");
      assert.ok(!shown.body.includes("SECRET-OWNER"));
      assert.ok(!shown.body.includes("SECRET-DATUM"));
      const meta = await sharp(shown.body).metadata();
      assert.deepEqual(
        [meta.format, meta.width, meta.height],
        ["webp", 960, 1600],
      );
      assert.deepEqual(
        [meta.exif, meta.xmp, meta.iptc, meta.orientation],
        [undefined, undefined, undefined, undefined],
      );
      assert.deepEqual(await recorded(one), [
        event(one, "asset.photo_added", null, { photoId: first.id }),
      ]);

      const second = await added(one, png, { who: admin });
      const third = await added(one, webp);
      assert.deepEqual([second.main, third.main], [false, false]);
      assert.deepEqual(await marks(one), [
        [first.id, 0, true],
        [second.id, 1, false],
        [third.id, 2, false],
      ]);
      await matched(one);
      assert.deepEqual(
        (await recorded(one))[1],
        event(one, "asset.photo_added", null, { photoId: second.id }, admin),
      );
      const { photos } = await answers(await list(one), 200);
      assert.deepEqual(
        photos.map(({ id, main }) => [id, main]),
        [
          [first.id, true],
          [second.id, false],
          [third.id, false],
        ],
      );
      for (const { url } of photos)
        assert.equal((await download(url)).status, 200);

      // --- Every role sees them; only two change them, from this origin.
      for (const options of [
        { who: reader },
        { who: null },
        { origin: null },
        { origin: "https://evil.test" },
      ]) {
        await refused(one, () => upload(one, png, options), 403);
        await refused(one, () => choose(one, second.id, options), 403);
        await refused(one, () => remove(one, second.id, options), 403);
      }
      await answers(await list(one, null), 403);

      // --- Another organization sees nothing and changes nothing.
      const other = await asset("O-1", theirKeeper, theirs);
      const elsewhere = { who: theirKeeper, id: theirs.id };
      await answers(await list(one, theirKeeper, theirs.id), 404);
      // To who is not a member, the organization does not exist.
      await answers(await list(one, theirKeeper), 404);
      await refused(one, () => upload(one, png, elsewhere), 404);
      await refused(one, () => upload(one, png, { who: theirKeeper }), 404);
      await refused(one, () => choose(one, second.id, elsewhere), 404);
      await refused(one, () => remove(one, second.id, elsewhere), 404);
      await refused(one, () => choose(other, second.id, elsewhere), 404);
      await refused(one, () => remove(other, second.id, elsewhere), 404);
      assert.deepEqual(
        await answers(await list(other, theirKeeper, theirs.id), 200),
        { photos: [] },
      );
      assert.equal(
        await db.assetPhoto.count({ where: { organizationId: theirs.id } }),
        0,
      );
      assert.deepEqual(await objects(`organizations/${theirs.id}/`), []);

      // --- Another main photo, and removing it.
      const chosen = await choose(one, second.id);
      assert.equal(chosen.headers.get("cache-control"), "no-store");
      const { photo: mainNow } = await answers(chosen, 200);
      assert.deepEqual([mainNow.id, mainNow.main], [second.id, true]);
      assert.equal((await download(mainNow.url)).status, 200);
      assert.deepEqual(await marks(one), [
        [first.id, 0, false],
        [second.id, 1, true],
        [third.id, 2, false],
      ]);
      assert.deepEqual(
        (await recorded(one)).at(-1),
        event(
          one,
          "asset.main_photo_changed",
          { photoId: first.id },
          { photoId: second.id },
        ),
      );
      await unchanged(one, async () =>
        answers(await choose(one, second.id.toUpperCase()), 200),
      );
      await refused(one, () => choose(one, randomUUID()), 404);
      await refused(one, () => remove(one, "not-an-id"), 404);

      assert.deepEqual(await answers(await remove(one, second.id), 200), {
        deleted: true,
      });
      // The oldest of the rest takes its place.
      assert.deepEqual(await marks(one), [
        [first.id, 0, true],
        [third.id, 2, false],
      ]);
      await matched(one);
      assert.equal((await download(mainNow.url)).status, 404);
      assert.deepEqual(
        (await recorded(one)).at(-1),
        event(
          one,
          "asset.photo_removed",
          { photoId: second.id },
          { mainPhotoId: first.id },
        ),
      );
      await answers(await remove(one, third.id), 200);
      await matched(one);
      assert.deepEqual(
        (await recorded(one)).at(-1),
        event(one, "asset.photo_removed", { photoId: third.id }, null),
      );
      await refused(one, () => remove(one, third.id), 404);

      // --- Five and no more.
      while ((await rows(one)).length < 5) await added(one);
      assert.deepEqual(
        (await rows(one)).map(({ slot }) => slot),
        [0, 1, 2, 3, 4],
      );
      await refused(one, () => upload(one), 409, FULL);
      await matched(one);

      // At once: the organization lock and the slots let exactly five in. From
      // three accounts, since one may only have some uploads inside at a time.
      const crowded = await asset("P-2");
      const otherKeeper = await newMember(
        db,
        organization,
        "EncargadoMaterial",
      );
      const changers = [keeper, admin, otherKeeper];
      const responses = await Promise.all(
        Array.from({ length: 8 }, (_, i) =>
          upload(crowded, png, { who: changers[i % changers.length] }),
        ),
      );
      const results = await Promise.all(
        responses.map(async (response) => ({
          status: response.status,
          body: await response.json(),
        })),
      );
      assert.deepEqual(
        results.map(({ status }) => status).sort(),
        [201, 201, 201, 201, 201, 409, 409, 409],
        JSON.stringify(results),
      );
      for (const { status, body } of results)
        if (status === 409) assert.equal(body.message, FULL);
      assert.deepEqual(
        (await rows(crowded)).map(({ slot }) => slot),
        [0, 1, 2, 3, 4],
      );
      assert.equal((await rows(crowded)).filter(({ main }) => main).length, 1);
      await matched(crowded);
      assert.equal((await recorded(crowded)).length, 5);

      // --- A change whose insert fails leaves neither a row nor an object.
      const broken = await asset("P-3");
      await added(broken);
      for (const table of ["AssetPhoto", "AuditEvent"])
        await withTrigger(
          db,
          { table, body: "RAISE EXCEPTION 'injected';" },
          () => refused(broken, () => upload(broken), 500),
        );
      await matched(broken);

      // --- Nor does one the database refuses at the commit, past the last
      // statement, where the service has to ask whether the row is there.
      await db.$executeRawUnsafe(
        `CREATE FUNCTION late() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'injected'; END; $$`,
      );
      await db.$executeRawUnsafe(
        `CREATE CONSTRAINT TRIGGER late AFTER INSERT ON "AssetPhoto" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION late()`,
      );
      try {
        await refused(broken, () => upload(broken), 500);
      } finally {
        await db.$executeRawUnsafe(`DROP TRIGGER late ON "AssetPhoto"`);
        await db.$executeRawUnsafe(`DROP FUNCTION late()`);
      }
      await matched(broken);

      // --- A deletion that commits while an upload waits for the lock is seen.
      const leaving = await asset("V-1");
      await refused(
        leaving,
        () =>
          whileLocked(
            db,
            organization,
            (tx) =>
              tx.asset.update({
                where: { id: leaving },
                data: { deletedAt: new Date() },
              }),
            () => upload(leaving),
          ),
        404,
      );

      // --- Changes at once keep five at most, one main, and a row per object.
      const busy = await asset("V-2");
      for (let round = 0; round < 6; round += 1) {
        const held = (await rows(busy)).slice(0, 2);
        const responses = await Promise.all([
          upload(busy),
          upload(busy),
          upload(busy),
          ...held.flatMap(({ id }) => [remove(busy, id), choose(busy, id)]),
        ]);
        for (const response of responses) {
          await response.arrayBuffer();
          assert.ok([200, 201, 404, 409].includes(response.status));
        }
        const now = await rows(busy);
        assert.ok(now.length <= 5);
        assert.equal(now.filter(({ main }) => main).length, now.length ? 1 : 0);
        await matched(busy);
      }

      // --- Files that are not accepted.
      const jpeg = await image(64, 64).jpeg().toBuffer();
      const gif = await image(8, 8).gif().toBuffer();
      const wide = await image(20_000, 1).png().toBuffer();
      const type = "Only JPEG, PNG and WebP images are accepted";
      for (const [what, request, status, message] of [
        ["text", () => upload(broken, Buffer.from("hello")), 415, type],
        ["GIF", () => upload(broken, gif), 415, type],
        [
          "a cut JPEG",
          () => upload(broken, jpeg.subarray(0, jpeg.length / 2)),
          400,
          "The image could not be read",
        ],
        [
          "more than 10 MB",
          () => upload(broken, Buffer.alloc(10 * 1024 * 1024 + 1)),
          413,
          "The file is larger than 10 MB",
        ],
        [
          "too many pixels on a side",
          () => upload(broken, wide),
          413,
          "The image is too large",
        ],
        [
          "no file",
          () => upload(broken, png, { raw: form() }),
          400,
          "Invalid request",
        ],
        [
          "two files",
          () =>
            upload(broken, png, {
              raw: form(["photo", png], ["photo", png]),
            }),
          400,
          "Invalid request",
        ],
        [
          "JSON",
          () => upload(broken, png, { raw: "{}", type: "application/json" }),
          415,
          "Unsupported Media Type",
        ],
      ]) {
        console.log(`refused: ${what}`);
        await refused(broken, request, status, message);
      }

      // --- What changed while the upload waited for the lock is seen.
      const waiting = await asset("P-4");
      await refused(
        waiting,
        () =>
          whileLocked(
            db,
            organization,
            (tx) =>
              tx.asset.update({
                where: { id: waiting },
                data: {
                  state: "DE_BAJA",
                  decommissionedOn: new Date(),
                  decommissionReason: "Dañado",
                },
              }),
            () => upload(waiting),
          ),
        409,
        RETIRED,
      );
      const demoted = await newMember(db, organization, "EncargadoMaterial");
      const stillThere = await asset("P-5");
      await refused(
        stillThere,
        () =>
          whileLocked(
            db,
            organization,
            (tx) =>
              tx.user.updateMany({
                where: { organizationId: organization, accountId: demoted.id },
                data: { role: "Consulta" },
              }),
            () => upload(stillThere, png, { who: demoted }),
          ),
        403,
      );

      // --- A baja keeps the photos, shows them and changes none.
      const retired = await asset("P-6");
      const kept = await added(retired);
      const spare = await added(retired);
      await answers(
        await call(
          "POST",
          `/organizations/${organization}/assets/${retired}/decommission`,
          {
            cookie: keeper.cookie,
            body: {
              decommissionedOn: new Date().toISOString().slice(0, 10),
              decommissionReason: "Dañado",
            },
          },
        ),
        200,
      );
      for (const request of [
        () => upload(retired),
        () => choose(retired, spare.id),
        () => remove(retired, kept.id),
      ])
        await refused(retired, request, 409, RETIRED);
      const seen = (await answers(await list(retired), 200)).photos;
      assert.deepEqual(
        seen.map(({ id, main }) => [id, main]),
        [
          [kept.id, true],
          [spare.id, false],
        ],
      );
      assert.equal((await download(seen[0].url)).status, 200);

      // --- A deleted asset is not reachable; its photos stay where they are.
      const deleted = await asset("P-7");
      const left = await added(deleted);
      await answers(
        await call(
          "DELETE",
          `/organizations/${organization}/assets/${deleted}`,
          { cookie: keeper.cookie },
        ),
        200,
      );
      await answers(await list(deleted), 404);
      for (const request of [
        () => upload(deleted),
        () => choose(deleted, left.id),
        () => remove(deleted, left.id),
      ])
        await refused(deleted, request, 404);
      assert.equal((await rows(deleted)).length, 1);
      await matched(deleted);

      // --- The database holds the limits, whatever writes the row.
      const insert = (assetId, slot, main) =>
        db.$executeRawUnsafe(
          `INSERT INTO "AssetPhoto" (id, "organizationId", "assetId", slot, main) VALUES ('${randomUUID()}', '${organization}', '${assetId}', ${slot}, ${main})`,
        );
      for (const [slot, main, constraint] of [
        [5, false, "AssetPhoto_slot_check"],
        [-1, false, "AssetPhoto_slot_check"],
        [0, false, "AssetPhoto_organizationId_assetId_slot_key"],
        [1, true, "AssetPhoto_organizationId_assetId_main_key"],
      ])
        await unchanged(broken, () =>
          assert.rejects(
            insert(broken, slot, main),
            (error) =>
              `${error.message} ${JSON.stringify(error.meta)}`.includes(
                constraint,
              ),
            constraint,
          ),
        );
    });

    // --- A storage that fails: nothing is written, and the log says what.
    const failing = await db.asset.findFirstOrThrow({
      where: { organizationId: organization, code: "P-3" },
    });
    const [held] = await rows(failing.id);
    const bucket = process.env.S3_BUCKET;
    const logged = [];
    const streams = [process.stdout, process.stderr].map((stream) => {
      const write = stream.write;
      stream.write = (chunk, ...rest) => {
        logged.push(String(chunk));
        return write.call(stream, chunk, ...rest);
      };
      return [stream, write];
    });
    process.env.S3_BUCKET = "no-such-bucket";
    try {
      await withApp(async (call) => {
        const { list, upload, remove } = calls(call);
        // The real bucket is the one that is looked at.
        const refusedUpload = async () => {
          const before = [await rows(failing.id), await recorded(failing.id)];
          const body = await answers(await upload(failing.id), 503);
          assert.deepEqual(body, {
            message: "Service Unavailable",
            statusCode: 503,
          });
          assert.deepEqual(
            [await rows(failing.id), await recorded(failing.id)],
            before,
          );
        };
        await refusedUpload();
        assert.match(logged.join(""), /Photo storage failed: NoSuchBucket/);
        assert.match(
          logged.join(""),
          new RegExp(
            `Photo object may be left in the storage: ${prefix(failing.id)}[0-9a-f-]{36}\\.webp \\(NoSuchBucket\\)`,
          ),
        );
        // Reading needs no call to the storage.
        await answers(await list(failing.id), 200);
        // The row goes; what could not be removed is reported by its key.
        await answers(await remove(failing.id, held.id), 200);
        assert.deepEqual(await rows(failing.id), []);
        assert.ok(
          logged
            .join("")
            .includes(
              `Photo object may be left in the storage: ${key(failing.id, held.id)} (NoSuchBucket)`,
            ),
        );
      });
    } finally {
      process.env.S3_BUCKET = bucket;
      for (const [stream, write] of streams) stream.write = write;
    }
    assert.deepEqual(await objects(prefix(failing.id)), [
      key(failing.id, held.id),
    ]);
    assert.ok(!logged.join("").includes(process.env.S3_SECRET_ACCESS_KEY));

    console.log("PASS asset photos");
    process.exitCode = 0;
  } finally {
    s3.destroy();
    await db.$disconnect();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
