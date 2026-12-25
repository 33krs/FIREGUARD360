if (process.env.FIREGUARD_TEST_ISOLATED !== "1") {
  throw new Error("An explicitly isolated test database is required");
}
// Fail unless the last line is reached.
process.exitCode = 1;
// The edges of the valuation (S2, S6.1, S6.7, S7): one answer for every asset
// that is not the reader's, the day of Santiago, the bounds of what is stored,
// and what a change to an asset does to its value.
const console = require("node:console");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const path = require("node:path");
const { answers, newMember, withApp } = require("./inventory-http.cjs");
const root = process.env.RUNTIME_DIR;
const load = (file) => require(path.join(root, file));
const { createDatabaseClient } = load("common/database.js");
const { valueAsset, valueInventory } = load(
  "modules/reportes/aplicacion/valuation.js",
);
const day = (text) => new Date(`${text}T00:00:00Z`);

(async () => {
  const db = createDatabaseClient(process.env.DATABASE_URL);
  // As the API connects: restricted by row-level security.
  const restricted = createDatabaseClient(process.env.APP_DATABASE_URL);
  try {
    const organization = async () => {
      const { id } = await db.organization.create({
        data: { name: `valuation edges ${randomUUID()}` },
      });
      const owned = { organizationId: id };
      const category = await db.category.create({
        data: { ...owned, group: "EppEra", name: "C", nameKey: randomUUID() },
      });
      const place = await db.place.create({
        data: { ...owned, name: "P", nameKey: randomUUID() },
      });
      const asset = (fields = {}) =>
        db.asset.create({
          data: {
            ...owned,
            code: randomUUID(),
            codeKey: randomUUID(),
            name: "Activo",
            categoryId: category.id,
            placeId: place.id,
            state: "OPERATIVO",
            qrToken: randomUUID(),
            acquisitionDate: day("2020-01-15"),
            cost: 1_200_000n,
            residualValue: 100_000n,
            usefulLifeMonths: 12,
            ...fields,
          },
        });
      return { id, asset, category, place };
    };
    const baja = {
      state: "DE_BAJA",
      decommissionedOn: day("2024-01-15"),
      decommissionReason: "rota",
    };
    const ours = await organization();
    const theirs = await organization();
    const clocked = await organization();
    const own = await ours.asset();
    const deleted = await ours.asset({ deletedAt: new Date() });
    const foreign = await theirs.asset();
    const foreignRetired = await theirs.asset(baja);
    const foreignUnknown = await theirs.asset({
      cost: null,
      residualValue: 0n,
    });
    const reader = await newMember(db, ours.id, "Consulta");
    const keeper = await newMember(db, ours.id, "EncargadoMaterial");
    const leaver = await newMember(db, ours.id, "Administrador");
    // A member of both reads each one's assets only through its own address.
    const both = await newMember(db, ours.id, "Administrador");
    await db.user.create({
      data: {
        organizationId: theirs.id,
        accountId: both.id,
        role: "Administrador",
      },
    });

    await withApp(async (call) => {
      const read = (id, who, organizationId = ours.id, options = {}) =>
        call("GET", `/organizations/${organizationId}/assets/${id}/valuation`, {
          cookie: who?.cookie,
          ...options,
        });
      const whole = (who, organizationId = ours.id, query = "") =>
        call("GET", `/organizations/${organizationId}/valuation${query}`, {
          cookie: who?.cookie,
        });
      /** All that an answer says, but its moment. */
      const said = async (response) => {
        const headers = Object.fromEntries(response.headers);
        delete headers.date;
        return {
          status: response.status,
          headers,
          body: await response.text(),
        };
      };

      // Another organization's asset, whatever its state, is one that is not.
      const nothing = await said(await read(randomUUID(), reader));
      assert.equal(nothing.status, 404);
      for (const { id } of [foreign, foreignRetired, foreignUnknown, deleted])
        for (const who of [reader, both])
          for (const written of [id, id.toUpperCase()])
            assert.deepEqual(await said(await read(written, who)), nothing);
      for (const id of ["x", "%00", "..%2F..", `${own.id}0`, "null", "%27"])
        assert.equal((await read(id, reader)).status, 404, id);
      const elsewhere = await answers(
        await read(foreign.id, both, theirs.id),
        200,
      );
      assert.deepEqual(elsewhere, { valuation: { currentValue: 100_000 } });
      assert.equal((await read(own.id, both, theirs.id)).status, 404);

      // An organization one is not in answers as one that is not.
      const noOrganization = await said(await whole(reader, randomUUID()));
      assert.notEqual(noOrganization.status, 200);
      assert.deepEqual(
        await said(await whole(reader, theirs.id)),
        noOrganization,
      );
      for (const id of [foreign.id, own.id, randomUUID()])
        assert.deepEqual(
          await said(await read(id, reader, theirs.id)),
          noOrganization,
        );
      assert.notEqual((await whole(reader, "x")).status, 200);
      for (const response of [
        await whole(undefined),
        await whole({ cookie: "session=nope" }),
        await read(own.id, { cookie: "session=nope" }),
      ])
        assert.equal(response.status, 403);

      // Nothing of the address widens what is read.
      const total = { total: 100_000, valued: 1, withoutData: 0 };
      for (const query of [
        "",
        `?organizationId=${theirs.id}`,
        "?state=DE_BAJA&deletedAt=1",
      ])
        assert.deepEqual(
          await answers(await whole(reader, ours.id, query), 200),
          {
            valuation: total,
          },
        );
      assert.deepEqual(
        await answers(
          await read(own.id.toUpperCase(), reader, ours.id.toUpperCase()),
          200,
        ),
        { valuation: { currentValue: 100_000 } },
      );
      for (const method of ["POST", "PUT", "PATCH", "DELETE"])
        assert.equal(
          (
            await call(method, `/organizations/${ours.id}/valuation`, {
              cookie: keeper.cookie,
              body: {},
            })
          ).status,
          404,
          method,
        );

      // Membership is asked for every time.
      assert.equal((await whole(leaver)).status, 200);
      await db.user.deleteMany({ where: { accountId: leaver.id } });
      assert.deepEqual(await said(await whole(leaver)), noOrganization);

      // The value follows the asset through its own routes.
      const collection = `/organizations/${ours.id}/assets`;
      const send = (method, route, body) =>
        call(method, `${collection}${route}`, { cookie: keeper.cookie, body });
      const { asset: made } = await answers(
        await send("POST", "", {
          code: "V-9",
          name: "Bomba",
          state: "OPERATIVO",
          categoryId: ours.category.id,
          placeId: ours.place.id,
          acquisitionDate: "2999-01-01",
          cost: 999_999_999_999,
          usefulLifeMonths: 2_147_483_647,
          residualValue: 0,
        }),
        201,
      );
      const now = async () =>
        (await answers(await read(made.id, reader), 200)).valuation
          .currentValue;
      assert.equal(await now(), 999_999_999_999);
      const change = async (fields) => {
        await answers(await send("PATCH", `/${made.id}`, fields), 200);
        return now();
      };
      assert.equal(await change({ cost: 500, residualValue: 500 }), 500);
      assert.equal(
        await change({ acquisitionDate: "1000-01-01", usefulLifeMonths: 1 }),
        500,
      );
      assert.equal(await change({ residualValue: 0 }), 0);
      assert.equal(await change({ usefulLifeMonths: null }), null);
      assert.deepEqual((await answers(await whole(reader), 200)).valuation, {
        ...total,
        withoutData: 1,
      });
      assert.equal(
        await change({ usefulLifeMonths: 12, acquisitionDate: "2999-01-01" }),
        500,
      );
      assert.deepEqual((await answers(await whole(reader), 200)).valuation, {
        total: 100_500,
        valued: 2,
        withoutData: 0,
      });
      await answers(
        await send("PATCH", `/${made.id}`, { acquisitionDate: "2020-01-01" }),
        200,
      );
      await answers(
        await send("POST", `/${made.id}/decommission`, {
          decommissionedOn: "2024-01-01",
          decommissionReason: "rota",
        }),
        200,
      );
      assert.equal(await now(), null);
      assert.deepEqual(
        (await answers(await whole(reader), 200)).valuation,
        total,
      );

      // Reading writes nothing.
      const stored = () =>
        db.$queryRaw`SELECT md5(string_agg(a::text, '' ORDER BY a.id)) AS assets,
          (SELECT count(*)::int FROM "AuditEvent" WHERE "organizationId" = ${ours.id}::uuid) AS events
          FROM "Asset" a WHERE a."organizationId" = ${ours.id}::uuid`;
      const before = await stored();
      await whole(reader);
      await read(own.id, reader);
      assert.deepEqual(await stored(), before);
    });

    // A month counts from midnight in Santiago, not in UTC.
    const monthly = await clocked.asset({
      acquisitionDate: day("2026-06-15"),
      residualValue: 0n,
    });
    const at = (instant) => () => new Date(instant);
    for (const [instant, value] of [
      ["2026-07-15T03:59:59Z", 1_200_000],
      ["2026-07-15T04:00:00Z", 1_100_000],
      ["2026-12-15T02:59:59Z", 700_000],
      ["2026-12-15T03:00:00Z", 600_000],
    ]) {
      assert.deepEqual(
        await valueAsset(restricted, clocked.id, monthly.id, at(instant)),
        { currentValue: value },
      );
      assert.deepEqual(
        await valueInventory(restricted, clocked.id, at(instant)),
        {
          total: value,
          valued: 1,
          withoutData: 0,
        },
      );
    }
    // The database holds the residual value at the cost or below it.
    await assert.rejects(clocked.asset({ cost: 1n, residualValue: 2n }));
    await assert.rejects(clocked.asset({ usefulLifeMonths: 0 }));
    console.log("PASS valuation boundaries");
    process.exitCode = 0;
  } finally {
    await db.$disconnect();
    await restricted.$disconnect();
  }
})().catch((error) => {
  console.error(error);
});
