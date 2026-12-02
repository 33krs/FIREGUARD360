if (process.env.FIREGUARD_TEST_ISOLATED !== "1") {
  throw new Error("An explicitly isolated test database is required");
}
// Fail unless the last line is reached: an event loop that empties early would
// otherwise exit as a success.
process.exitCode = 1;
// The list of assets over HTTP, against the database: I-14, a cursor that
// pages 250+ assets without repeating or skipping any, and I-15, a deleted
// asset that no list, read or scan reaches.
const console = require("node:console");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const path = require("node:path");
const { Buffer } = require("node:buffer");
const { URLSearchParams } = require("node:url");
const { answers, newMember, withApp } = require("./inventory-http.cjs");
const root = process.env.RUNTIME_DIR;
const { createDatabaseClient } = require(path.join(root, "common/database.js"));
const { issueQrToken } = require(
  path.join(root, "modules/inventario/dominio/qr-token.js"),
);
const { assetSearchKey } = require(
  path.join(root, "modules/inventario/dominio/asset-list.js"),
);

const PAGE = 50;

(async () => {
  const db = createDatabaseClient(process.env.DATABASE_URL);
  try {
    const { id: organization } = await db.organization.create({
      data: { name: "asset-list" },
    });
    const { id: other } = await db.organization.create({
      data: { name: "asset-list-other" },
    });
    const added = async (table, organizationId, data) =>
      (await db[table].create({ data: { organizationId, ...data } })).id;
    const named = (value) => ({ name: value, nameKey: value });
    const category = (value, organizationId = organization) =>
      added("category", organizationId, {
        group: "MaterialMenor",
        ...named(value),
      });
    const place = (value, parentId = null, organizationId = organization) =>
      added("place", organizationId, { parentId, ...named(value) });

    const hoses = await category("manguera");
    const nozzles = await category("pitón");
    const root_ = await place("cuartel");
    const hall = await place("sala", root_);
    const shelf = await place("estante", hall);
    const store = await place("bodega");
    const foreignPlace = await place("ajena", null, other);
    const foreignCategory = await category("ajena", other);

    const reader = await newMember(db, organization, "Consulta");
    const keeper = await newMember(db, organization, "EncargadoMaterial");
    const stranger = await newMember(db, other, "Administrador");

    /** An asset as the database holds it; the search key as the API writes it. */
    let serial = 0;
    const asset = (code, name, columns = {}, organizationId = organization) => {
      const record = {
        id: randomUUID(),
        organizationId,
        code,
        codeKey: code.toLowerCase(),
        name,
        categoryId: nozzles,
        placeId: store,
        state: "OPERATIVO",
        serialNumber: null,
        qrToken: issueQrToken(),
        createdAt: new Date(Date.UTC(2026, 0, 1) + serial++ * 1000),
        // A DE_BAJA asset has the day and the reason it was retired for.
        ...(columns.state === "DE_BAJA" && {
          decommissionedOn: new Date(Date.UTC(2026, 0, 1)),
          decommissionReason: "Retirada",
        }),
        ...columns,
      };
      return { ...record, searchKey: assetSearchKey(record) };
    };

    await withApp(async (call) => {
      const send = (
        method,
        route,
        body,
        { who = reader, organizationId = organization } = {},
      ) =>
        call(method, `/organizations/${organizationId}/assets${route}`, {
          cookie: who?.cookie,
          body,
        });
      /** One page of the list, answered by the API. */
      const page = async (query = {}, options) => {
        const text = new URLSearchParams(query).toString();
        return answers(
          await send("GET", text ? `?${text}` : "", undefined, options),
          200,
        );
      };
      const codes = async (query, options) =>
        (await page(query, options)).assets.map(({ code }) => code);
      /** Every page, from the first to the last. */
      const everything = async (query = {}) => {
        const pages = [];
        let cursor;
        do {
          const next = await page({ ...query, ...(cursor && { cursor }) });
          pages.push(next);
          cursor = next.nextCursor ?? undefined;
        } while (cursor);
        return pages;
      };

      // --- I-14: 262 assets, three at a time sharing the moment they were made,
      // so that a page ends in the middle of a group.
      const crowd = Array.from({ length: 262 }, (_, index) =>
        asset(`P-${String(index).padStart(3, "0")}`, `Pieza ${index}`, {
          createdAt: new Date(
            Date.UTC(2026, 0, 1) + Math.floor(index / 3) * 1000,
          ),
        }),
      );
      await db.asset.createMany({ data: crowd });
      const newestFirst = (rows) =>
        [...rows]
          .sort(
            (a, b) =>
              b.createdAt - a.createdAt ||
              (a.id < b.id ? 1 : a.id > b.id ? -1 : 0),
          )
          .map(({ id }) => id);
      const expected = newestFirst(crowd);

      const pages = await everything();
      assert.deepEqual(
        pages.map(({ assets }) => assets.length),
        [PAGE, PAGE, PAGE, PAGE, PAGE, 12],
      );
      assert.deepEqual(
        pages.flatMap(({ assets }) => assets.map(({ id }) => id)),
        expected,
      );
      assert.equal(pages.at(-1).nextCursor, null);
      assert.ok(pages.slice(0, -1).every(({ nextCursor }) => nextCursor));
      // A page of exactly 50 is the last one: there is no empty page after it.
      await db.asset.updateMany({
        where: { code: { in: crowd.slice(250).map(({ code }) => code) } },
        data: { deletedAt: new Date() },
      });
      const exact = await everything();
      assert.equal(exact.length, 5);
      assert.equal(exact.at(-1).nextCursor, null);
      assert.equal(exact.at(-1).assets.length, PAGE);
      await db.asset.updateMany({
        where: { code: { in: crowd.slice(250).map(({ code }) => code) } },
        data: { deletedAt: null },
      });

      // Whatever happens between two pages, none repeats and none that was not
      // touched is skipped: a newer asset, a deleted one, the one the cursor
      // points at.
      const first = await page();
      const newer = asset("NEW-1", "Nueva", {
        createdAt: new Date(Date.UTC(2027, 0, 1)),
      });
      await db.asset.create({ data: newer });
      const doomed = first.assets.at(-1).id;
      await db.asset.update({
        where: { id: doomed },
        data: { deletedAt: new Date() },
      });
      const second = await page({ cursor: first.nextCursor });
      assert.deepEqual(
        second.assets.map(({ id }) => id),
        expected.slice(PAGE, 2 * PAGE),
      );
      assert.ok(!second.assets.some(({ id }) => id === newer.id));
      await db.asset.update({
        where: { id: doomed },
        data: { deletedAt: null },
      });
      await db.asset.delete({ where: { id: newer.id } });

      // --- I-15: a deleted asset is not listed, whatever the filter is, and
      // nothing reaches it.
      const gone = asset("GONE-1", "Pitón borrado", { serialNumber: "SG-1" });
      const goneBaja = asset("GONE-2", "Pitón borrado de baja", {
        state: "DE_BAJA",
      });
      await db.asset.createMany({
        data: [
          { ...gone, deletedAt: new Date() },
          { ...goneBaja, deletedAt: new Date() },
        ],
      });
      for (const query of [
        {},
        { q: "borrado" },
        { q: "sg-1" },
        { state: "DE_BAJA" },
        { state: "OPERATIVO", categoryId: nozzles },
        { placeId: store },
      ])
        assert.deepEqual(
          (await everything(query))
            .flatMap(({ assets }) => assets)
            .filter(({ code }) => code.startsWith("GONE")),
          [],
          JSON.stringify(query),
        );
      await answers(await send("GET", `/${gone.id}`), 404);
      assert.equal(
        (await call("GET", `/qr/${gone.qrToken}`, { cookie: keeper.cookie }))
          .status,
        404,
      );
      // The code of a deleted asset is free again.
      const reused = await answers(
        await send(
          "POST",
          "",
          {
            code: "gone-1",
            name: "Pitón nuevo",
            categoryId: nozzles,
            placeId: store,
            state: "OPERATIVO",
          },
          { who: keeper },
        ),
        201,
      );
      assert.equal(reused.asset.code, "gone-1");

      // --- Search: case, accents, code, name and serial number.
      const named_ = [
        asset("BX-04", "Pitón de 38", { serialNumber: "SN-4471" }),
        asset("BX-05", "Manguera de 70", { categoryId: hoses }),
        asset("ÁR-1", "Cañería de reserva"),
        asset("PCT-1", "Descuento 100% completo"),
        asset("UND_1", "Guarda_plana"),
      ];
      await db.asset.createMany({ data: named_ });
      const found = async (q, extra = {}) =>
        (await everything({ q, ...extra }))
          .flatMap(({ assets }) => assets.map(({ code }) => code))
          .toSorted();
      assert.deepEqual(await found("piton"), ["BX-04", "gone-1"]);
      for (const typed of ["Pitón", "PITÓN", "pit", "ITO"])
        assert.ok((await found(typed)).includes("BX-04"), typed);
      assert.deepEqual(await found("bx-04"), ["BX-04"]);
      assert.deepEqual(await found("BX-0"), ["BX-04", "BX-05"]);
      assert.deepEqual(await found("sn-4471"), ["BX-04"]);
      assert.deepEqual(await found("cañeria"), ["ÁR-1"]);
      assert.deepEqual(await found("CANERIA"), ["ÁR-1"]);
      assert.deepEqual(await found("ar-1"), ["ÁR-1"]);
      // Every word must be found, in any order.
      assert.deepEqual(await found("38 piton"), ["BX-04"]);
      assert.deepEqual(await found("piton manguera"), []);
      assert.deepEqual(await found("nothing like this"), []);
      // % and _ are characters, not wildcards.
      assert.deepEqual(await found("100%"), ["PCT-1"]);
      assert.deepEqual(await found("%"), ["PCT-1"]);
      assert.deepEqual(await found("_"), ["UND_1"]);
      assert.deepEqual(await found("d_ra"), []);
      // A search pages like the rest.
      const many = await everything({ q: "pieza" });
      assert.equal(many.flatMap(({ assets }) => assets).length, 262);
      assert.equal(many.length, 6);

      // --- Filters.
      const at = (code, placeId, categoryId = nozzles, state = "OPERATIVO") =>
        asset(code, `Ubicado ${code}`, { placeId, categoryId, state });
      await db.asset.createMany({
        data: [
          at("F-ROOT", root_),
          at("F-HALL", hall),
          at("F-SHELF", shelf, hoses),
          at("F-STORE", store, hoses),
          at("F-REPAIR", store, nozzles, "EN_MANTENCION"),
          at("F-BAJA", store, nozzles, "DE_BAJA"),
        ],
      });
      const only = async (query) =>
        (await found("ubicado", query)).filter((code) => code.startsWith("F-"));
      assert.deepEqual(await only({}), [
        "F-HALL",
        "F-REPAIR",
        "F-ROOT",
        "F-SHELF",
        "F-STORE",
      ]);
      assert.deepEqual(await only({ placeId: root_ }), [
        "F-HALL",
        "F-ROOT",
        "F-SHELF",
      ]);
      assert.deepEqual(await only({ placeId: hall }), ["F-HALL", "F-SHELF"]);
      assert.deepEqual(await only({ placeId: shelf }), ["F-SHELF"]);
      assert.deepEqual(await only({ placeId: store }), ["F-REPAIR", "F-STORE"]);
      assert.deepEqual(await only({ categoryId: hoses }), [
        "F-SHELF",
        "F-STORE",
      ]);
      assert.deepEqual(await only({ state: "EN_MANTENCION" }), ["F-REPAIR"]);
      // DE_BAJA only when it is asked for.
      assert.deepEqual(await only({ state: "DE_BAJA" }), ["F-BAJA"]);
      assert.deepEqual(await only({ state: "OPERATIVO", placeId: store }), [
        "F-STORE",
      ]);
      assert.deepEqual(
        await only({ placeId: store, categoryId: nozzles, state: "OPERATIVO" }),
        [],
      );
      // What belongs to another organization is a place or a category that is
      // not there.
      assert.deepEqual(await only({ placeId: foreignPlace }), []);
      assert.deepEqual(await only({ categoryId: foreignCategory }), []);
      assert.deepEqual(await only({ placeId: randomUUID() }), []);

      // --- Another organization's assets are never in the list.
      const theirs = asset("THEIRS-1", "Pitón ajeno", {}, other);
      await db.asset.create({
        data: {
          ...theirs,
          categoryId: foreignCategory,
          placeId: foreignPlace,
        },
      });
      assert.ok(!(await found("ajeno")).includes("THEIRS-1"));
      assert.deepEqual(
        await codes({}, { who: stranger, organizationId: other }),
        ["THEIRS-1"],
      );

      // --- What cannot be asked for is refused, and nothing is listed.
      for (const query of [
        { q: "a".repeat(101) },
        { q: "a b c d e f g h i" },
        { categoryId: "x" },
        { placeId: "x" },
        { state: "BAJA" },
        { state: "" },
        { cursor: "x" },
        { cursor: first.nextCursor.slice(1) },
        { cursor: `${first.nextCursor}=` },
        // What the database cannot store is not a search nor a moment.
        { q: "a\u0000b" },
        { q: "🔥".repeat(101) },
        ...[
          "0000-01-01T00:00:00.000Z",
          "-000001-01-01T00:00:00.000Z",
          "-004713-01-01T00:00:00.000Z",
          "-271821-04-20T00:00:00.000Z",
        ].map((moment) => ({
          cursor: Buffer.from(
            JSON.stringify([moment, "00000000-0000-4000-8000-000000000001"]),
          ).toString("base64url"),
        })),
      ])
        await answers(
          await send("GET", `?${new URLSearchParams(query)}`),
          400,
          "Invalid request",
        );
      // A hundred characters are a hundred, whatever they are made of.
      await answers(
        await send("GET", `?${new URLSearchParams({ q: "🔥".repeat(100) })}`),
        200,
      );
      // The same name twice is two values, not one.
      await answers(await send("GET", "?q=a&q=b"), 400, "Invalid request");
      await answers(await send("GET", "?state=OPERATIVO&state=DE_BAJA"), 400);

      // --- The search key follows the asset.
      const made = await answers(
        await send(
          "POST",
          "",
          {
            code: "K-1",
            name: "Linterna",
            categoryId: nozzles,
            placeId: store,
            state: "OPERATIVO",
            serialNumber: "Ñandú-9",
          },
          { who: keeper },
        ),
        201,
      );
      assert.deepEqual(await found("linterna"), ["K-1"]);
      assert.deepEqual(await found("nandu"), ["K-1"]);
      await answers(
        await send(
          "PATCH",
          `/${made.asset.id}`,
          { name: "Farol", serialNumber: null },
          { who: keeper },
        ),
        200,
      );
      assert.deepEqual(await found("linterna"), []);
      assert.deepEqual(await found("nandu"), []);
      assert.deepEqual(await found("farol"), ["K-1"]);
      assert.deepEqual(await found("k-1"), ["K-1"]);

      // --- Everyone who can read can list; a request with no session or from outside the organization cannot.
      assert.ok((await codes({}, { who: keeper })).length > 0);
      assert.equal(
        (await send("GET", "", undefined, { who: null })).status,
        403,
      );
      await answers(await send("GET", "", undefined, { who: stranger }), 404);
    });
    console.log("PASS asset list");
    process.exitCode = 0;
  } finally {
    await db.$disconnect();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
