if (process.env.FIREGUARD_TEST_ISOLATED !== "1") {
  throw new Error("An explicitly isolated test database is required");
}
// Fail unless the last line is reached: an event loop that empties early would
// otherwise exit as a success.
process.exitCode = 1;
// Assets over HTTP and in the database. The API under test connects as the user
// row-level security restricts; the owner prepares and inspects.
const console = require("node:console");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const path = require("node:path");
const {
  answers,
  auditOf,
  newMember,
  overlap,
  whileLocked,
  withApp,
  withTrigger,
} = require("./inventory-http.cjs");
const root = process.env.RUNTIME_DIR;
const { createDatabaseClient } = require(path.join(root, "common/database.js"));
const { inOrganization } = require(
  path.join(root, "common/organization-scope.js"),
);
const { issueQrToken, readQrToken } = require(
  path.join(root, "modules/inventario/dominio/qr-token.js"),
);

const TAKEN = "An asset with that code already exists";
const INVALID = "Invalid request";

const without = (record, field) =>
  Object.fromEntries(Object.entries(record).filter(([key]) => key !== field));

(async () => {
  const db = createDatabaseClient(process.env.DATABASE_URL);
  const appDb = createDatabaseClient(process.env.APP_DATABASE_URL);
  try {
    /** An organization with two categories and two places of its own. */
    const newOrganization = async (name) => {
      const { id } = await db.organization.create({ data: { name } });
      const added = async (table, data) =>
        (await db[table].create({ data: { organizationId: id, ...data } })).id;
      const named = (value) => ({ name: value, nameKey: value });
      const category = (value) =>
        added("category", { group: "MaterialMenor", ...named(value) });
      return {
        id,
        categories: [await category("pitón"), await category("manguera")],
        places: [
          await added("place", named("bodega")),
          await added("place", named("sala")),
        ],
      };
    };
    const ours = await newOrganization("assets");
    const theirs = await newOrganization("assets-other");
    const organization = ours.id;
    const other = theirs.id;
    const member = (role, organizationId = organization) =>
      newMember(db, organizationId, role);
    const admin = await member("Administrador");
    const keeper = await member("EncargadoMaterial");
    const operator = await member("Operador");
    const reader = await member("Consulta");
    const stranger = await member("Administrador", other);
    const abroad = { who: stranger, organizationId: other };

    const rows = async () => ({
      assets: await db.asset.findMany({ orderBy: { id: "asc" } }),
      events: await db.auditEvent.findMany({ orderBy: { id: "asc" } }),
    });
    const nothingChanged = async (use) => {
      const before = await rows();
      await use();
      assert.deepEqual(await rows(), before);
    };
    const events = (entityId) => auditOf(db, entityId);
    const record = (action, after, before = null, who = keeper) => ({
      organizationId: organization,
      actorAccountId: who.id,
      action,
      entityType: "Asset",
      before,
      after,
    });

    /** What an asset of an organization must be sent with. */
    const required = (code, owner = ours) => ({
      code,
      name: "Pitón de 38",
      categoryId: owner.categories[0],
      placeId: owner.places[0],
      state: "OPERATIVO",
    });
    const empty = {
      // In a place, not inside a cart.
      containerId: null,
      brand: null,
      model: null,
      serialNumber: null,
      acquisitionDate: null,
      expiryDate: null,
      cost: null,
      usefulLifeMonths: null,
      residualValue: 0,
    };
    // Every limit of the ranges, to see that it comes back as sent.
    const full = {
      ...required("BX-04"),
      // It is in a place, not inside a cart.
      containerId: null,
      brand: "Elkhart",
      model: "Chief 4000",
      serialNumber: "SN-1",
      acquisitionDate: "1000-01-01",
      expiryDate: "9999-12-31",
      cost: 999999999999,
      usefulLifeMonths: 2147483647,
      residualValue: 999999999999,
    };

    await withApp(async (call) => {
      /** `route` is what follows `assets`. */
      const send = (
        method,
        route,
        body,
        { who = keeper, organizationId = organization, ...options } = {},
      ) =>
        call(method, `/organizations/${organizationId}/assets${route}`, {
          cookie: who?.cookie,
          body,
          ...options,
        });
      const create = async (body, options) =>
        (await answers(await send("POST", "", body, options), 201)).asset;
      const change = (asset, body, options) =>
        send("PATCH", `/${asset.id}`, body, options);
      const read = (asset, options) =>
        send("GET", `/${asset.id}`, undefined, options);
      const list = async (options) =>
        (await answers(await send("GET", "", undefined, options), 200)).assets;

      // Reading needs `read`; changing needs `inventory:manage`.
      for (const who of [admin, keeper, operator, reader])
        assert.deepEqual(await list({ who }), []);
      await answers(await send("GET", "", undefined, { who: stranger }), 404);
      await answers(await send("GET", "", undefined, { who: null }), 403);
      await nothingChanged(async () => {
        const body = required("NO-1");
        for (const who of [operator, reader, null])
          await answers(await send("POST", "", body, { who }), 403);
        await answers(await send("POST", "", body, { who: stranger }), 404);
        for (const origin of [null, "https://evil.example.test"])
          await answers(await send("POST", "", body, { origin }), 403);
        await answers(
          await send("POST", "", body, { type: "text/plain" }),
          415,
        );
      });

      // Create: stored trimmed and composed, answered as sent, and recorded.
      const first = await create({
        ...full,
        code: " BX-04 ",
        name: "  Pitón   de 38 ",
        categoryId: full.categoryId.toUpperCase(),
        organizationId: other,
        id: randomUUID(),
        deletedAt: "2020-01-01",
      });
      assert.deepEqual(first, { id: first.id, ...full });
      const stored = await db.asset.findUniqueOrThrow({
        where: { id: first.id },
      });
      assert.deepEqual(
        {
          ...stored,
          createdAt: null,
          acquisitionDate: stored.acquisitionDate.toISOString(),
          expiryDate: stored.expiryDate.toISOString(),
        },
        {
          ...first,
          organizationId: organization,
          codeKey: "bx-04",
          searchKey: "bx-04 piton de 38 sn-1",
          // Only a baja gives them a value.
          decommissionedOn: null,
          decommissionReason: null,
          acquisitionDate: "1000-01-01T00:00:00.000Z",
          expiryDate: "9999-12-31T00:00:00.000Z",
          cost: 999999999999n,
          residualValue: 999999999999n,
          createdAt: null,
          deletedAt: null,
          // Given by the API, which only answers it to a read of this asset.
          qrToken: readQrToken(stored.qrToken),
        },
      );
      assert.ok(Math.abs(Date.now() - stored.createdAt.getTime()) < 60_000);
      assert.deepEqual(await answers(await read(first, { who: reader }), 200), {
        asset: { ...first, qrToken: stored.qrToken },
      });
      assert.deepEqual(await events(first.id), [record("asset.created", full)]);
      const bare = await create(required("Ñ/1_a.b"), { who: admin });
      assert.deepEqual(bare, { id: bare.id, ...required("Ñ/1_a.b"), ...empty });

      // I-04: a code once per organization, ignoring case.
      await nothingChanged(async () => {
        for (const code of ["BX-04", "bx-04", " Bx-04 "])
          await answers(await send("POST", "", required(code)), 409, TAKEN);
        await answers(await send("POST", "", required("ñ/1_A.B")), 409, TAKEN);
        await answers(await change(bare, { code: "bx-04" }), 409, TAKEN);
      });
      const foreign = await create(required("BX-04", theirs), abroad);
      assert.deepEqual(await list(abroad), [foreign]);

      // I-01: nothing of another organization is found, in any direction.
      await nothingChanged(async () => {
        for (const [column, ids] of [
          ["categoryId", [theirs.categories[0], randomUUID(), ours.places[0]]],
          ["placeId", [theirs.places[0], randomUUID(), ours.categories[0]]],
        ])
          for (const id of ids) {
            await answers(
              await send("POST", "", { ...required("NO-1"), [column]: id }),
              404,
            );
            // Where an asset is does not change with an edit: a transfer moves it.
            await answers(
              await change(first, { [column]: id }),
              column === "placeId" ? 400 : 404,
            );
          }
        await answers(await read(foreign), 404);
        await answers(await change(foreign, { name: "Mío" }), 404);
        await answers(await read(first, abroad), 404);
        await answers(await change(first, { name: "Mío" }, abroad), 404);
        // The organization named in the URL is not theirs to enter.
        await answers(await read(first, { who: stranger }), 404);
        await answers(
          await change(first, { name: "Mío" }, { who: stranger }),
          404,
        );
        await answers(await read(first, { who: null }), 403);
        for (const id of [randomUUID(), "nope", "%00", `${first.id}%00`]) {
          await answers(await read({ id }), 404);
          await answers(await change({ id }, { name: "Otro" }), 404);
        }
        await answers(
          await send("GET", "", undefined, { organizationId: "nope" }),
          404,
        );
        // A path that cannot be decoded is the client's error.
        assert.equal((await read({ id: "%E0%A4%A" })).status, 400);
      });

      // No input is a server error: every one of these is refused.
      const surrogate = "BX-\u{1F692}".slice(0, 4);
      const wrong = {
        code: ["", "BX 04", "x".repeat(51), "BX\u0000", surrogate, 7, ["BX"]],
        name: ["", "a\nb", "a\u0000", surrogate, "x".repeat(101), 3, {}],
        brand: ["", "\u0000", "\udc00", 1],
        model: ["x".repeat(101), true],
        serialNumber: ["​", ["SN"]],
        state: ["DE_BAJA", "operativo", "", 1, ["OPERATIVO"]],
        categoryId: ["nope", "", 7, `${ours.categories[0]}\u0000`, surrogate],
        placeId: ["nope", {}, [ours.places[0]]],
        acquisitionDate: [
          "2023-02-29",
          "0999-12-31",
          "10000-01-01",
          "2020-01-01\u0000",
          "2020-01-01T00:00:00Z",
          20200101,
        ],
        expiryDate: ["tomorrow", "", {}],
        cost: [-1, 1.5, 1000000000000, 1e300, "10", true, {}, [1]],
        usefulLifeMonths: [0, -1, 1.5, 2147483648, 1e300, "1"],
        residualValue: [-1, 0.5, "0", 1e300, 1000000000000],
      };
      const bodies = [
        ...Object.entries(wrong).flatMap(([field, values]) =>
          values.map((value) => ({ [field]: value })),
        ),
        ...["code", "name", "categoryId", "placeId", "state"].map((field) => ({
          [field]: null,
        })),
      ];
      // Written as they are: not what JSON.stringify would write.
      const written = (body) => ({ raw: body });
      const raws = [
        '{"cost":1e400}',
        '{"usefulLifeMonths":-1e400}',
        '{"cost":99999999999999999999999999}',
        "{",
        '"text"',
        "null",
        "[]",
      ];
      await nothingChanged(async () => {
        for (const body of bodies) {
          const response = await send("POST", "", {
            ...required("NO-1"),
            cost: 10,
            ...body,
          });
          await answers(response, 400, INVALID);
          await answers(await change(first, body), 400, INVALID);
        }
        for (const missing of Object.keys(required("NO-1")))
          await answers(
            await send("POST", "", without(required("NO-1"), missing)),
            400,
            INVALID,
          );
        for (const raw of raws) {
          await answers(await send("POST", "", undefined, written(raw)), 400);
          await answers(await change(first, undefined, written(raw)), 400);
        }
        const huge = { ...required("NO-1"), name: "x".repeat(200_000) };
        assert.equal((await send("POST", "", huge)).status, 413);
        // The residual value against the cost, on the asset that would result.
        for (const body of [
          { residualValue: 1 },
          { cost: 10, residualValue: 11 },
        ]) {
          await answers(
            await send("POST", "", { ...required("NO-1"), ...body }),
            400,
            INVALID,
          );
          await answers(await change(bare, body), 400, INVALID);
        }
        for (const body of [{ cost: 1 }, { cost: null }, {}, { id: bare.id }])
          await answers(await change(first, body), 400, INVALID);
        // Its state follows its orders, so an edit does not change it, whatever
        // else it asks for.
        for (const body of [
          { state: "EN_MANTENCION" },
          { name: "Otro", state: "EN_MANTENCION" },
        ])
          await answers(await change(first, body), 400, INVALID);
        for (const who of [operator, reader, null])
          await answers(await change(first, { name: "Otro" }, { who }), 403);
        await answers(
          await change(first, { name: "Otro" }, { origin: null }),
          403,
        );
        await answers(
          await change(first, { name: "Otro" }, { type: "text/plain" }),
          415,
        );
        // What it already has: accepted, and nothing to record. Where it is
        // is not part of an edit.
        for (const body of [
          { name: full.name },
          without(without(full, "placeId"), "containerId"),
          { code: " BX-04 " },
        ])
          assert.deepEqual(await answers(await change(first, body), 200), {
            asset: first,
          });
      });

      // Change: only what is sent; null empties; recorded before and after.
      const changes = {
        name: "Pitón de 52",
        categoryId: ours.categories[1],
        model: "Chief 5000",
        brand: null,
        expiryDate: "2030-06-15",
      };
      const moved = { ...first, ...changes };
      assert.deepEqual(await answers(await change(first, changes), 200), {
        asset: moved,
      });
      const emptied = { cost: null, residualValue: null, expiryDate: null };
      const last = { ...moved, ...emptied, residualValue: 0, code: "bx-04" };
      assert.deepEqual(
        await answers(
          await change(first, { ...emptied, code: "bx-04" }, { who: admin }),
          200,
        ),
        { asset: last },
      );
      const kept = (asset) => without(asset, "id");
      assert.deepEqual((await events(first.id)).slice(1), [
        record("asset.updated", kept(moved), full),
        record("asset.updated", kept(last), kept(moved), admin),
      ]);

      // A deleted asset is gone, and its code can be used again.
      await db.asset.update({
        where: { id: first.id },
        data: { deletedAt: new Date() },
      });
      await nothingChanged(async () => {
        await answers(await read(first), 404);
        await answers(await change(first, { name: "Otro" }), 404);
      });
      assert.deepEqual(
        (await list()).map(({ id }) => id),
        [bare.id],
      );
      const again = await create(required("BX-04"));
      assert.notEqual(again.id, first.id);

      // Requests for one code at a time: one is created, the rest see it.
      assert.deepEqual(
        await overlap(
          db,
          () => send("POST", "", required("C-1")),
          ...["c-1", "C-1", "c-1", "C-1", "c-1"].map(
            (code) => () => send("POST", "", required(code)),
          ),
        ),
        [201, 409, 409, 409, 409, 409],
      );
      assert.equal(
        await db.asset.count({
          where: { organizationId: organization, codeKey: "c-1" },
        }),
        1,
      );
      assert.deepEqual(
        await overlap(
          db,
          () => change(bare, { code: "D-1" }),
          () => change(again, { code: "d-1" }),
        ),
        [200, 409],
      );

      // An edit is judged on what an overlapping one left behind.
      const shared = await create({ ...required("R-1"), cost: 100 });
      assert.deepEqual(
        await overlap(
          db,
          () => change(shared, { cost: 50 }),
          () => change(shared, { residualValue: 80 }),
        ),
        [200, 400],
      );
      assert.deepEqual(
        await overlap(
          db,
          () => change(shared, { brand: "B" }),
          () => change(shared, { model: "M" }),
        ),
        [200, 200],
      );
      const sharedNow = (await answers(await read(shared), 200)).asset;
      assert.deepEqual(without(sharedNow, "qrToken"), {
        ...shared,
        cost: 50,
        brand: "B",
        model: "M",
      });

      // The guard answers before the organization is locked: whoever stops
      // being allowed meanwhile cannot finish the change.
      const lost = {
        demoted: (tx, accountId) =>
          tx.user.updateMany({
            where: { organizationId: organization, accountId },
            data: { role: "Consulta" },
          }),
        removed: (tx, accountId) =>
          tx.user.deleteMany({
            where: { organizationId: organization, accountId },
          }),
      };
      for (const request of [
        (who) => send("POST", "", required("NO-1"), { who }),
        (who) => change(again, { name: "Otro" }, { who }),
      ])
        for (const lose of Object.values(lost)) {
          const actor = await member("EncargadoMaterial");
          await nothingChanged(async () =>
            answers(
              await whileLocked(
                db,
                organization,
                (tx) => lose(tx, actor.id),
                () => request(actor),
              ),
              403,
            ),
          );
        }

      // The change and its record are written together or not at all.
      await withTrigger(
        db,
        { table: "AuditEvent", body: "RAISE EXCEPTION 'probe';" },
        () =>
          nothingChanged(async () => {
            for (const response of [
              await send("POST", "", required("NO-1")),
              await change(again, { name: "Otro" }),
            ])
              assert.equal(response.status, 500);
          }),
      );

      // The list: the newest 50 not deleted, newest first, ties by identifier.
      const crowded = await newOrganization("assets-crowded");
      const viewer = await member("Consulta", crowded.id);
      const start = Date.parse("2026-01-01T00:00:00.000Z");
      const many = Array.from({ length: 56 }, (_, index) => ({
        ...required(`L-${index}`, crowded),
        id: randomUUID(),
        organizationId: crowded.id,
        codeKey: `l-${index}`,
        qrToken: issueQrToken(),
        // Three at a time share a moment.
        createdAt: new Date(start + Math.floor(index / 3) * 1000),
        // The two newest are deleted.
        deletedAt: index >= 54 ? new Date() : null,
      }));
      await db.asset.createMany({ data: many });
      const newest = many
        .filter(({ deletedAt }) => !deletedAt)
        .sort((a, b) => b.createdAt - a.createdAt || (a.id < b.id ? 1 : -1))
        .slice(0, 50)
        .map(({ id }) => id);
      assert.deepEqual(
        (await list({ who: viewer, organizationId: crowded.id })).map(
          ({ id }) => id,
        ),
        newest,
      );
    });

    // I-01: the API's database user cannot reach another organization's asset,
    // nor delete or move any.
    const target = await db.asset.findFirstOrThrow({
      where: { organizationId: organization },
    });
    const query = (organizationId, text) =>
      inOrganization(appDb, organizationId, (tx) =>
        tx.$queryRaw(Object.assign([text], { raw: [text] })),
      );
    await nothingChanged(async () => {
      for (const text of [
        `SELECT id FROM "Asset" WHERE id = '${target.id}'`,
        `UPDATE "Asset" SET name = 'taken' WHERE id = '${target.id}' RETURNING 1`,
      ])
        assert.deepEqual(await query(other, text), [], text);
      for (const text of [
        `DELETE FROM "Asset" WHERE id = '${target.id}'`,
        `UPDATE "Asset" SET "organizationId" = '${other}' WHERE id = '${target.id}'`,
      ])
        await assert.rejects(
          query(organization, text),
          /permission denied/,
          text,
        );
    });
    console.log("PASS assets");
    process.exitCode = 0;
  } finally {
    await Promise.all([db.$disconnect(), appDb.$disconnect()]);
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
