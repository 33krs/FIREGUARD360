if (process.env.FIREGUARD_TEST_ISOLATED !== "1") {
  throw new Error("An explicitly isolated test database is required");
}
// Fail unless the last line is reached: an event loop that empties early would
// otherwise exit as a success.
process.exitCode = 1;
// The baja and the deletion of an asset over HTTP, against the database: who
// may, what they ask for, what is kept, and what the database itself refuses
// once an asset is DE_BAJA.
const console = require("node:console");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const path = require("node:path");
const { URLSearchParams } = require("node:url");
const {
  answers,
  auditOf,
  newMember,
  overlap,
  withApp,
} = require("./inventory-http.cjs");
const root = process.env.RUNTIME_DIR;
const { createDatabaseClient } = require(path.join(root, "common/database.js"));
const { inOrganization } = require(
  path.join(root, "common/organization-scope.js"),
);

const INVALID = "Invalid request";
const TAKEN = "An asset with that code already exists";
const REASON = "Dañada en el incendio";

const day = (offsetDays = 0) =>
  new Date(Date.now() + offsetDays * 86_400_000).toISOString().slice(0, 10);

(async () => {
  const db = createDatabaseClient(process.env.DATABASE_URL);
  const appDb = createDatabaseClient(process.env.APP_DATABASE_URL);
  try {
    const newOrganization = async (name) => {
      const { id } = await db.organization.create({ data: { name } });
      const added = async (table, data) =>
        (await db[table].create({ data: { organizationId: id, ...data } })).id;
      return {
        id,
        category: await added("category", {
          group: "MaterialMenor",
          name: "pitón",
          nameKey: "pitón",
        }),
        place: await added("place", { name: "bodega", nameKey: "bodega" }),
      };
    };
    const ours = await newOrganization("decommission");
    const theirs = await newOrganization("decommission-other");
    const organization = ours.id;
    const admin = await newMember(db, organization, "Administrador");
    const keeper = await newMember(db, organization, "EncargadoMaterial");
    const operator = await newMember(db, organization, "Operador");
    const reader = await newMember(db, organization, "Consulta");
    const stranger = await newMember(db, theirs.id, "Administrador");

    await withApp(async (call) => {
      const send = (method, route, who, body) =>
        call(method, `/organizations/${organization}/assets${route}`, {
          cookie: who?.cookie,
          body,
        });
      const create = async (code, fields = {}) =>
        (
          await answers(
            await send("POST", "", keeper, {
              code,
              name: `Pitón ${code}`,
              categoryId: ours.category,
              placeId: ours.place,
              state: "OPERATIVO",
              ...fields,
            }),
            201,
          )
        ).asset;
      const decommission = (assetId, body, who = keeper) =>
        send("POST", `/${assetId}/decommission`, who, body);
      const remove = (assetId, who = keeper) =>
        send("DELETE", `/${assetId}`, who);
      const baja = { decommissionedOn: day(), decommissionReason: REASON };
      const rows = async () => ({
        assets: await db.asset.findMany({ orderBy: { id: "asc" } }),
        events: await db.auditEvent.findMany({ orderBy: { id: "asc" } }),
      });
      const nothingChanged = async (use) => {
        const before = await rows();
        await use();
        assert.deepEqual(await rows(), before);
      };

      // --- A baja keeps the asset, with its day and its reason.
      const first = await create("B-1", { acquisitionDate: "2020-03-01" });
      const retired = await answers(await decommission(first.id, baja), 200);
      assert.deepEqual(retired, {
        asset: { ...first, state: "DE_BAJA", ...baja },
      });
      assert.deepEqual(
        Object.keys(retired.asset).slice(-2),
        ["decommissionedOn", "decommissionReason"],
        "the day and the reason come last",
      );
      const stored = await db.asset.findUniqueOrThrow({
        where: { id: first.id },
      });
      assert.equal(stored.state, "DE_BAJA");
      assert.equal(stored.decommissionedOn.toISOString().slice(0, 10), day());
      assert.equal(stored.decommissionReason, REASON);
      assert.equal(stored.deletedAt, null);
      const events = await auditOf(db, first.id);
      assert.equal(events.length, 2);
      assert.deepEqual(events[1], {
        organizationId: organization,
        actorAccountId: keeper.id,
        action: "asset.decommissioned",
        entityType: "Asset",
        before: { state: "OPERATIVO" },
        after: { state: "DE_BAJA", ...baja },
      });
      // It is read with them, and found only when its state is asked for.
      const read = (
        await answers(await send("GET", `/${first.id}`, reader), 200)
      ).asset;
      assert.equal(read.decommissionedOn, day());
      assert.equal(read.decommissionReason, REASON);
      const list = async (query) =>
        (
          await answers(
            await send("GET", `?${new URLSearchParams(query)}`, reader),
            200,
          )
        ).assets;
      assert.deepEqual(await list({ q: "B-1" }), []);
      const listed = await list({ q: "B-1", state: "DE_BAJA" });
      assert.deepEqual(
        listed.map(({ id }) => id),
        [first.id],
      );
      assert.equal(listed[0].decommissionReason, REASON);
      // It stays in the history: its code is still taken, and its QR still reads.
      await answers(
        await send("POST", "", keeper, {
          code: "b-1",
          name: "Otro",
          categoryId: ours.category,
          placeId: ours.place,
          state: "OPERATIVO",
        }),
        409,
        TAKEN,
      );
      const scan = await call("GET", `/qr/${read.qrToken}`, {
        cookie: reader.cookie,
      });
      assert.equal(scan.status, 200);
      // An administrator may too, and a day long ago when nothing says
      // when it was acquired.
      const second = await create("B-2");
      const longAgo = {
        decommissionedOn: "1000-01-01",
        decommissionReason: "x",
      };
      assert.deepEqual(
        (await answers(await decommission(second.id, longAgo, admin), 200))
          .asset,
        { ...second, state: "DE_BAJA", ...longAgo },
      );
      // An asset in maintenance has an order open, and a baja waits until it is
      // closed, which puts the asset back in operation.
      const third = await create("B-3", { state: "EN_MANTENCION" });
      await answers(
        await decommission(third.id, baja),
        409,
        "An asset with an open work order cannot be decommissioned until it is closed",
      );
      const [pending] = await db.workOrder.findMany({
        where: { assetId: third.id },
      });
      await answers(
        await call(
          "POST",
          `/organizations/${organization}/maintenance/orders/${pending.id}/complete`,
          { cookie: keeper.cookie, body: {} },
        ),
        200,
      );
      await answers(await decommission(third.id, baja), 200);
      assert.deepEqual((await auditOf(db, third.id))[1].before, {
        state: "OPERATIVO",
      });

      // --- What is refused changes nothing.
      const open = await create("B-4", { acquisitionDate: "2020-03-01" });
      await nothingChanged(async () => {
        for (const [who, status] of [
          [operator, 403],
          [reader, 403],
          [null, 403],
          [stranger, 404],
        ])
          await answers(await decommission(open.id, baja, who), status);
        await answers(
          await call(
            "POST",
            `/organizations/${organization}/assets/${open.id}/decommission`,
            { cookie: keeper.cookie, origin: "https://evil.test", body: baja },
          ),
          403,
        );
        await answers(
          await call(
            "POST",
            `/organizations/${organization}/assets/${open.id}/decommission`,
            {
              cookie: keeper.cookie,
              raw: JSON.stringify(baja),
              type: "text/plain",
            },
          ),
          415,
        );
        for (const raw of ["{", '"text"', "null", "[]"])
          await answers(
            await call(
              "POST",
              `/organizations/${organization}/assets/${open.id}/decommission`,
              { cookie: keeper.cookie, raw },
            ),
            400,
          );
        for (const body of [
          {},
          { decommissionedOn: day() },
          { decommissionReason: REASON },
          { ...baja, decommissionedOn: "2026-02-30" },
          { ...baja, decommissionedOn: null },
          { ...baja, decommissionedOn: 20260304 },
          { ...baja, decommissionReason: "   " },
          { ...baja, decommissionReason: "x".repeat(501) },
          { ...baja, decommissionReason: null },
          { ...baja, decommissionReason: "a\u0000b" },
          // Not in the future, nor before it was acquired.
          { ...baja, decommissionedOn: day(2) },
          { ...baja, decommissionedOn: "2020-02-29" },
        ])
          await answers(await decommission(open.id, body), 400, INVALID);
        for (const id of ["nope", randomUUID()])
          await answers(await decommission(id, baja), 404);
      });
      // The reason may be as long as 500 characters, in lines.
      const long = await create("B-5");
      const reason = `${"Línea\n".repeat(83)}fin`.slice(0, 500);
      assert.equal(
        (
          await answers(
            await decommission(long.id, {
              ...baja,
              decommissionReason: reason,
            }),
            200,
          )
        ).asset.decommissionReason,
        reason,
      );

      // --- A baja is for good.
      await nothingChanged(async () => {
        await answers(
          await decommission(first.id, { ...baja, decommissionReason: "Otra" }),
          409,
          "The asset is already decommissioned",
        );
        await answers(
          await send("PATCH", `/${first.id}`, keeper, { name: "Otro" }),
          409,
          "A decommissioned asset cannot be edited",
        );
        // Not to take the baja back.
        await answers(
          await send("PATCH", `/${first.id}`, keeper, { state: "OPERATIVO" }),
          409,
          "A decommissioned asset cannot be edited",
        );
        // Nor is it how an asset is retired.
        await answers(
          await send("PATCH", `/${open.id}`, keeper, { state: "DE_BAJA" }),
          400,
          INVALID,
        );
        await answers(
          await send("POST", `/${first.id}/qr`, keeper),
          409,
          "A decommissioned asset cannot get a new QR",
        );
        await answers(
          await remove(first.id),
          409,
          "A decommissioned asset cannot be deleted",
        );
      });

      // --- Once DE_BAJA, not even the database lets it change: not by the
      // API's own role, not by its owner, and not to take the baja back.
      const finalRefusal = /A decommissioned asset cannot be changed/;
      for (const change of [
        { name: "Otro" },
        { state: "OPERATIVO" },
        {
          state: "EN_MANTENCION",
          decommissionedOn: null,
          decommissionReason: null,
        },
        { decommissionReason: "Otra" },
        { deletedAt: new Date() },
        { qrToken: "x".repeat(22) },
      ]) {
        await assert.rejects(
          db.asset.update({ where: { id: first.id }, data: change }),
          finalRefusal,
          JSON.stringify(change),
        );
        await assert.rejects(
          inOrganization(appDb, organization, (tx) =>
            tx.asset.update({ where: { id: first.id }, data: change }),
          ),
          finalRefusal,
          JSON.stringify(change),
        );
      }
      assert.deepEqual(
        await db.asset.findUniqueOrThrow({ where: { id: first.id } }),
        stored,
      );

      // --- The baja is whole in the database: both or neither, and only
      // for a DE_BAJA asset, and one that is DE_BAJA has it.
      const fresh = await create("B-6", { acquisitionDate: "2020-03-01" });
      const base = (code) => ({
        organizationId: organization,
        code,
        codeKey: code.toLowerCase(),
        name: code,
        categoryId: ours.category,
        placeId: ours.place,
        qrToken: randomUUID().replaceAll("-", "").slice(0, 22),
      });
      const date = (text) => new Date(`${text}T00:00:00.000Z`);
      for (const [title, attempt, constraint] of [
        [
          "a day without a reason",
          () =>
            db.asset.update({
              where: { id: fresh.id },
              data: { state: "DE_BAJA", decommissionedOn: date(day()) },
            }),
          /Asset_decommission_check/,
        ],
        [
          "a reason without a day",
          () =>
            db.asset.update({
              where: { id: fresh.id },
              data: { state: "DE_BAJA", decommissionReason: "x" },
            }),
          /Asset_decommission_check/,
        ],
        [
          "a baja on an asset in use",
          () =>
            db.asset.update({
              where: { id: fresh.id },
              data: { decommissionedOn: date(day()), decommissionReason: "x" },
            }),
          /Asset_decommission_check/,
        ],
        [
          "a reason of 501 characters",
          () =>
            db.asset.update({
              where: { id: fresh.id },
              data: {
                state: "DE_BAJA",
                decommissionedOn: date(day()),
                decommissionReason: "x".repeat(501),
              },
            }),
          /Asset_decommission_check/,
        ],
        [
          "a baja before the acquisition",
          () =>
            db.asset.update({
              where: { id: fresh.id },
              data: {
                state: "DE_BAJA",
                decommissionedOn: date("2020-02-29"),
                decommissionReason: "x",
              },
            }),
          /Asset_decommission_check/,
        ],
        [
          "DE_BAJA without its day and reason",
          () =>
            db.asset.update({
              where: { id: fresh.id },
              data: { state: "DE_BAJA" },
            }),
          /Asset_decommissioned_has_reason_check/,
        ],
        [
          "DE_BAJA created without its day and reason",
          () => db.asset.create({ data: { ...base("B-7"), state: "DE_BAJA" } }),
          /Asset_decommissioned_has_reason_check/,
        ],
      ])
        await assert.rejects(attempt(), constraint, title);
      assert.equal(
        (await db.asset.findUniqueOrThrow({ where: { id: fresh.id } })).state,
        "OPERATIVO",
      );

      // --- Deleting one that was registered by mistake.
      const mistake = await create("D-1", { serialNumber: "SN-D1" });
      const token = (
        await answers(await send("GET", `/${mistake.id}`, reader), 200)
      ).asset.qrToken;
      await nothingChanged(async () => {
        for (const [who, status] of [
          [operator, 403],
          [reader, 403],
          [null, 403],
          [stranger, 404],
        ])
          await answers(await remove(mistake.id, who), status);
        await answers(
          await call(
            "DELETE",
            `/organizations/${organization}/assets/${mistake.id}`,
            { cookie: keeper.cookie, origin: "https://evil.test" },
          ),
          403,
        );
        for (const id of ["nope", randomUUID()])
          await answers(await remove(id), 404);
      });
      assert.deepEqual(await answers(await remove(mistake.id), 200), {
        deleted: true,
      });
      const gone = await db.asset.findUniqueOrThrow({
        where: { id: mistake.id },
      });
      assert.ok(Math.abs(Date.now() - gone.deletedAt.getTime()) < 60_000);
      assert.equal(gone.state, "OPERATIVO");
      // The record is what the asset was, and says who deleted it.
      const asset = Object.fromEntries(
        Object.entries(mistake).filter(([field]) => field !== "id"),
      );
      const [created, deleted] = await auditOf(db, mistake.id);
      assert.equal(created.action, "asset.created");
      assert.deepEqual(deleted, {
        organizationId: organization,
        actorAccountId: keeper.id,
        action: "asset.deleted",
        entityType: "Asset",
        before: asset,
        after: null,
      });
      // It is gone from the page, the list, the search and the QR.
      await answers(await send("GET", `/${mistake.id}`, reader), 404);
      assert.deepEqual(await list({ q: "D-1" }), []);
      assert.deepEqual(await list({ q: "SN-D1", state: "OPERATIVO" }), []);
      assert.equal(
        (await call("GET", `/qr/${token}`, { cookie: reader.cookie })).status,
        404,
      );
      // Only once; and nothing else about it can be done.
      await nothingChanged(async () => {
        await answers(await remove(mistake.id), 404);
        await answers(
          await send("PATCH", `/${mistake.id}`, keeper, { name: "Otro" }),
          404,
        );
        await answers(await decommission(mistake.id, baja), 404);
        await answers(await send("POST", `/${mistake.id}/qr`, keeper), 404);
      });
      // Its code can be used again.
      const again = await create("D-1");
      assert.notEqual(again.id, mistake.id);

      // --- Two at once: one wins, and the other finds what it left. Never both
      // retired and deleted, and never neither.
      const race = async (title, one, other, accepted) => {
        const target = await create(title);
        const statuses = (await Promise.all([one(target.id), other(target.id)]))
          .map((response) => response.status)
          .sort()
          .join();
        assert.ok(accepted.includes(statuses), `${title}: ${statuses}`);
        const row = await db.asset.findUniqueOrThrow({
          where: { id: target.id },
        });
        assert.notEqual(row.state === "DE_BAJA", row.deletedAt !== null, title);
      };
      await race(
        "R-1",
        (id) => decommission(id, baja),
        (id) => decommission(id, baja),
        ["200,409"],
      );
      await race("R-2", remove, remove, ["200,404"]);
      // The baja first leaves it to the deletion to be refused (409); the deletion
      // first leaves it to the baja to find nothing (404).
      for (let attempt = 0; attempt < 6; attempt++)
        await race(`R-3-${attempt}`, (id) => decommission(id, baja), remove, [
          "200,404",
          "200,409",
        ]);

      // --- Held inside the first request's transaction, every other request
      // finds what it left: after a baja, nothing else can be done to the asset;
      // after a deletion, the asset is not there.
      const others = (id) => [
        () => decommission(id, baja),
        () => remove(id),
        () => send("PATCH", `/${id}`, keeper, { name: "tarde" }),
        () => send("POST", `/${id}/qr`, keeper),
      ];
      const retiredFirst = await create("H-1");
      assert.deepEqual(
        await overlap(
          db,
          () => decommission(retiredFirst.id, baja),
          ...others(retiredFirst.id),
        ),
        [200, 409, 409, 409, 409],
      );
      const deletedFirst = await create("H-2");
      assert.deepEqual(
        await overlap(
          db,
          () => remove(deletedFirst.id),
          ...others(deletedFirst.id),
        ),
        [200, 404, 404, 404, 404],
      );
    });
    console.log("PASS asset decommission");
    process.exitCode = 0;
  } finally {
    await Promise.all([db.$disconnect(), appDb.$disconnect()]);
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
