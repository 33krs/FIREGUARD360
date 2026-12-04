if (process.env.FIREGUARD_TEST_ISOLATED !== "1") {
  throw new Error("An explicitly isolated test database is required");
}
// Fail unless the last line is reached: an event loop that empties early would
// otherwise exit as a success.
process.exitCode = 1;
// The label sheets over HTTP, with real data of the database (I-12 for PDF):
// what is printed for named assets, a place and a cart, who may ask and what is
// refused. The API under test connects as the user row-level security
// restricts; the owner prepares and inspects.
const console = require("node:console");
const assert = require("node:assert/strict");
const { Buffer } = require("node:buffer");
const { randomUUID } = require("node:crypto");
const path = require("node:path");
const { answers, newMember, ORIGIN, withApp } = require("./inventory-http.cjs");
const { readLabels } = require("./pdf-labels.cjs");
const root = process.env.RUNTIME_DIR;
const { createDatabaseClient } = require(path.join(root, "common/database.js"));
const { issueQrToken } = require(
  path.join(root, "modules/inventario/dominio/qr-token.js"),
);

const EMPTY = "There are no assets to label";
const RETIRED = "A decommissioned asset has no label";
const TOO_MANY = "A sheet can hold at most 500 labels";
const BUSY = "A label sheet is already being made; try again shortly";

const spaceless = (text) => text.replace(/\s/g, "");

(async () => {
  const db = createDatabaseClient(process.env.DATABASE_URL);
  try {
    const newOrganization = async (name) => {
      const { id } = await db.organization.create({ data: { name } });
      const added = async (table, data) =>
        (await db[table].create({ data: { organizationId: id, ...data } })).id;
      const place = (label, parentId = null) =>
        added("place", { name: label, nameKey: label, parentId });
      const station = await place("cuartel");
      return {
        id,
        station,
        room: await place("sala", station),
        yard: await place("patio"),
        empty: await place("vacio"),
        crowded: await place("galpon"),
        mayor: await added("category", {
          group: "MaterialMayor",
          name: "carro",
          nameKey: "carro",
        }),
        minor: await added("category", {
          group: "MaterialMenor",
          name: "manguera",
          nameKey: "manguera",
        }),
      };
    };
    const ours = await newOrganization("labels");
    const theirs = await newOrganization("labels-other");
    const member = (role, organizationId = ours.id) =>
      newMember(db, organizationId, role);
    const admin = await member("Administrador");
    const keeper = await member("EncargadoMaterial");
    const operator = await member("Operador");
    const reader = await member("Consulta");
    const stranger = await member("Administrador", theirs.id);

    const rows = async () => ({
      assets: await db.asset.findMany({ orderBy: { id: "asc" } }),
      events: await db.auditEvent.findMany({ orderBy: { id: "asc" } }),
    });

    await withApp(async (call) => {
      const make = async (code, fields, who = keeper, owner = ours) =>
        (
          await answers(
            await call("POST", `/organizations/${owner.id}/assets`, {
              cookie: who.cookie,
              body: {
                code,
                name: `Activo ${code}`,
                state: "OPERATIVO",
                categoryId: owner.minor,
                ...fields,
              },
            }),
            201,
          )
        ).asset;
      const ask = (
        body,
        { who = keeper, organizationId = ours.id, ...options } = {},
      ) =>
        call("POST", `/organizations/${organizationId}/labels`, {
          cookie: who?.cookie,
          body,
          ...options,
        });
      const refused = async (body, status, message, options) =>
        answers(await ask({ size: 3, ...body }, options), status, message);

      /** The labels of the answered document, each read back from its bytes. */
      const printed = async (body, options) => {
        const response = await ask({ size: 3, ...body }, options);
        assert.equal(response.status, 200, `${JSON.stringify(body)}`);
        assert.equal(response.headers.get("content-type"), "application/pdf");
        assert.equal(
          response.headers.get("content-disposition"),
          'attachment; filename="etiquetas.pdf"',
        );
        assert.equal(response.headers.get("cache-control"), "no-store");
        const document = Buffer.from(await response.arrayBuffer());
        assert.equal(
          response.headers.get("content-length"),
          String(document.length),
        );
        return readLabels(document);
      };
      /** Each label says exactly what the database holds of one asset. */
      const matches = async (labels, assets) => {
        const stored = await db.asset.findMany({
          where: { id: { in: assets.map(({ id }) => id) } },
        });
        assert.deepEqual(
          labels.map(({ address, lines }) => ({
            address,
            text: spaceless(lines.map(({ text }) => text).join("")),
          })),
          assets.map(({ id }) => {
            const { code, name, qrToken } = stored.find((row) => row.id === id);
            return {
              address: `${ORIGIN}/q/${qrToken}`,
              text: spaceless(code + name),
            };
          }),
        );
      };

      // A place with an inner place and a cart, and a place beside it.
      const cart = await make("C-1", {
        categoryId: ours.mayor,
        placeId: ours.station,
      });
      const inCart = await make("H-10", { containerId: cart.id });
      const alsoInCart = await make("H-2", { containerId: cart.id });
      const inRoom = await make("S-1", {
        placeId: ours.room,
        name: "Equipo de respiración autónoma ñandú",
      });
      const outside = await make("P-1", { placeId: ours.yard });
      const retired = await make("R-1", { placeId: ours.station });
      await db.asset.update({
        where: { id: retired.id },
        data: {
          state: "DE_BAJA",
          decommissionedOn: new Date("2026-01-01T00:00:00.000Z"),
          decommissionReason: "Retired",
        },
      });
      const gone = await make("D-1", { placeId: ours.station });
      await db.asset.update({
        where: { id: gone.id },
        data: { deletedAt: new Date() },
      });
      const foreign = await make(
        "C-1",
        { categoryId: theirs.mayor, placeId: theirs.station },
        stranger,
        theirs,
      );

      const before = await rows();

      // Named assets, whatever the order they are named in, by code.
      await matches(
        await printed({ assetIds: [outside.id, inCart.id, alsoInCart.id] }),
        [alsoInCart, inCart, outside],
      );
      // A place: with its inner places and carts, without retired or deleted.
      await matches(await printed({ placeId: ours.station }), [
        cart,
        alsoInCart,
        inCart,
        inRoom,
      ]);
      await matches(await printed({ placeId: ours.room }), [inRoom]);
      // A cart: what is inside, not the cart.
      await matches(await printed({ containerId: cart.id }), [
        alsoInCart,
        inCart,
      ]);
      // Every size, and the administrator too.
      for (const size of [2, 5])
        await matches(
          await printed({ size, assetIds: [outside.id] }, { who: admin }),
          [outside],
        );

      // Only who manages the inventory, from the application's own origin.
      const asked = { assetIds: [outside.id] };
      for (const who of [operator, reader, null])
        await refused(asked, 403, undefined, { who });
      for (const origin of [null, "https://evil.example.test"])
        await refused(asked, 403, undefined, { origin });
      await refused(asked, 404, undefined, { who: stranger });
      await refused(asked, 404, undefined, {
        who: stranger,
        organizationId: theirs.id,
      });

      // Nothing of another organization, nothing deleted or unknown.
      for (const body of [
        { assetIds: [foreign.id] },
        { assetIds: [outside.id, gone.id] },
        { assetIds: [randomUUID()] },
        { placeId: theirs.station },
        { placeId: randomUUID() },
        { containerId: foreign.id },
        { containerId: randomUUID() },
      ])
        await refused(body, 404, "Not Found");
      await refused({ assetIds: [outside.id, retired.id] }, 409, RETIRED);
      await refused({ placeId: ours.empty }, 409, EMPTY);
      await refused({ containerId: outside.id }, 409, EMPTY);
      for (const body of [
        {},
        { size: 4, assetIds: [outside.id] },
        { assetIds: [] },
        { assetIds: ["nope"] },
        { placeId: ours.station, containerId: cart.id },
        { assetIds: [outside.id], organizationId: theirs.id },
      ])
        await refused(body, 400, "Invalid request");

      // Making a sheet changes nothing and records nothing.
      assert.deepEqual(await rows(), before);

      // The most a sheet holds, by place and by name, and one more.
      const crowd = Array.from({ length: 500 }, (_, number) => ({
        id: randomUUID(),
        organizationId: ours.id,
        code: `G-${number + 1}`,
        codeKey: `g-${number + 1}`,
        name: `Manguera ${number + 1}`,
        categoryId: ours.minor,
        placeId: ours.crowded,
        state: "OPERATIVO",
        qrToken: issueQrToken(),
      }));
      await db.asset.createMany({ data: crowd });
      const named = crowd.map(({ id }) => id);
      // One at a time: another asked for meanwhile is told to wait.
      const [first, second] = await Promise.all(
        [1, 2].map(() => ask({ size: 2, placeId: ours.crowded })),
      );
      const [made, waiting] =
        first.status === 200 ? [first, second] : [second, first];
      await answers(waiting, 503, BUSY);
      assert.equal(waiting.headers.get("retry-after"), "5");
      assert.equal(made.status, 200);
      await matches(readLabels(Buffer.from(await made.arrayBuffer())), crowd);
      assert.equal((await printed({ assetIds: named })).length, 500);
      await refused({ assetIds: [...named, outside.id] }, 409, TOO_MANY);
      await db.asset.update({
        where: { id: outside.id },
        data: { placeId: ours.crowded },
      });
      await refused({ placeId: ours.crowded }, 409, TOO_MANY);
    });
    console.log("PASS label sheets");
    process.exitCode = 0;
  } finally {
    await db.$disconnect();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
