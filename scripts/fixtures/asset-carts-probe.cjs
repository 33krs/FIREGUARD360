if (process.env.FIREGUARD_TEST_ISOLATED !== "1") {
  throw new Error("An explicitly isolated test database is required");
}
// Fail unless the last line is reached: an event loop that empties early would
// otherwise exit as a success.
process.exitCode = 1;
// The carts over HTTP, against the database: an asset in a place or inside a
// cart, what the list says of both, what a cart with contents refuses, the baja
// that takes an asset out of its cart, and the changes that race for the same
// cart, which the organization lock puts in order.
const console = require("node:console");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { URLSearchParams } = require("node:url");
const {
  answers,
  auditOf,
  newMember,
  overlap,
  withApp,
} = require("./inventory-http.cjs");
const path = require("node:path");
const root = process.env.RUNTIME_DIR;
const { createDatabaseClient } = require(path.join(root, "common/database.js"));

const INVALID = "Invalid request";
const REASON = "Dañada en el incendio";
const day = () => new Date().toISOString().slice(0, 10);

(async () => {
  const db = createDatabaseClient(process.env.DATABASE_URL);
  try {
    const newOrganization = async (name) => {
      const { id } = await db.organization.create({ data: { name } });
      const added = async (table, data) =>
        (await db[table].create({ data: { organizationId: id, ...data } })).id;
      return {
        id,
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
        spare: await added("category", {
          group: "MaterialMayor",
          name: "unidad",
          nameKey: "unidad",
        }),
        bay: await added("place", { name: "bodega", nameKey: "bodega" }),
        yard: await added("place", { name: "patio", nameKey: "patio" }),
      };
    };
    const ours = await newOrganization("carts");
    const theirs = await newOrganization("carts-other");
    const organization = ours.id;
    const keeper = await newMember(db, organization, "EncargadoMaterial");
    const reader = await newMember(db, organization, "Consulta");
    const theirKeeper = await newMember(db, theirs.id, "EncargadoMaterial");

    await withApp(async (call) => {
      const send = (method, route, who, body, id = organization) =>
        call(method, `/organizations/${id}/${route}`, {
          cookie: who?.cookie,
          body,
        });
      const asset = (route, method, who, body) =>
        send(method, `assets${route}`, who, body);
      const make = async (code, fields, who = keeper, id = organization) =>
        (
          await answers(
            await send(
              "POST",
              "assets",
              who,
              { code, name: `Activo ${code}`, state: "OPERATIVO", ...fields },
              id,
            ),
            201,
          )
        ).asset;
      // Where an asset is changes with a transfer, not with an edit.
      const transfer = (assetId, where, who = keeper) =>
        send("POST", `assets/${assetId}/movements`, who, {
          operationId: randomUUID(),
          kind: "transfer",
          ...where,
        });
      const cartIn = (code, place = ours.bay, category = ours.mayor) =>
        make(code, { categoryId: category, placeId: place });
      const into = (code, container, category = ours.minor) =>
        make(code, { categoryId: category, containerId: container });
      const list = async (query) =>
        answers(
          await asset(`?${new URLSearchParams(query)}`, "GET", reader),
          200,
        );
      const codes = async (query) =>
        (await list(query)).assets.map(({ code }) => code).sort();
      const stored = (id) => db.asset.findUniqueOrThrow({ where: { id } });
      const state = async () => ({
        assets: await db.asset.findMany({ orderBy: { id: "asc" } }),
        events: await db.auditEvent.findMany({ orderBy: { id: "asc" } }),
      });
      const nothingChanged = async (use) => {
        const before = await state();
        await use();
        assert.deepEqual(await state(), before);
      };
      const refused = (request, status, message) =>
        nothingChanged(async () => answers(await request(), status, message));

      // --- A cart holds assets, which are where the cart is.
      const cart = await cartIn("C-1");
      assert.equal(cart.containerId, null);
      const hose = await into("H-1", cart.id);
      assert.equal(hose.placeId, null);
      assert.equal(hose.containerId, cart.id);
      const row = await stored(hose.id);
      assert.equal(row.placeId, null);
      assert.equal(row.containerId, cart.id);
      assert.deepEqual(
        (await answers(await asset(`/${hose.id}`, "GET", reader), 200)).asset
          .containerId,
        cart.id,
      );
      assert.deepEqual((await auditOf(db, hose.id))[0].after, {
        code: "H-1",
        name: "Activo H-1",
        categoryId: ours.minor,
        placeId: null,
        containerId: cart.id,
        state: "OPERATIVO",
        brand: null,
        model: null,
        serialNumber: null,
        acquisitionDate: null,
        expiryDate: null,
        cost: null,
        usefulLifeMonths: null,
        residualValue: 0,
      });

      // --- The list finds what is inside by the cart, and says which cart.
      assert.deepEqual(await codes({ containerId: cart.id }), ["H-1"]);
      assert.deepEqual(await codes({ placeId: ours.bay }), ["C-1", "H-1"]);
      assert.deepEqual(await codes({ placeId: ours.yard }), []);
      assert.deepEqual(await codes({ q: "H-1" }), ["H-1"]);
      assert.deepEqual((await list({ q: "H-1" })).containers, [
        {
          id: cart.id,
          code: "C-1",
          name: "Activo C-1",
          placeId: ours.bay,
        },
      ]);
      assert.deepEqual((await list({ q: "C-1" })).containers, []);
      // Moving the cart moves what is inside it, with no change to its rows.
      const before = await stored(hose.id);
      await answers(await transfer(cart.id, { placeId: ours.yard }), 201);
      assert.deepEqual(await stored(hose.id), before);
      assert.deepEqual(await codes({ placeId: ours.yard }), ["C-1", "H-1"]);
      assert.deepEqual(await codes({ placeId: ours.bay }), []);

      // --- In a place or inside a cart, one and only one.
      const fields = (extra) => ({
        code: "X-1",
        name: "X",
        categoryId: ours.minor,
        state: "OPERATIVO",
        ...extra,
      });
      for (const extra of [
        { placeId: ours.bay, containerId: cart.id },
        {},
        { containerId: null },
        { placeId: null },
      ])
        await refused(
          () => asset("", "POST", keeper, fields(extra)),
          400,
          INVALID,
        );
      // An edit does not say where an asset is, whatever it sends: neither for
      // a cart, nor for what is inside one, nor for both at once.
      for (const [target, where] of [
        [cart.id, { placeId: null }],
        [hose.id, { placeId: null }],
        [hose.id, { placeId: ours.bay, containerId: cart.id }],
        [hose.id, { containerId: cart.id }],
      ])
        await refused(
          () => asset(`/${target}`, "PATCH", keeper, where),
          400,
          INVALID,
        );
      // A transfer names one place or one cart, never both nor neither.
      for (const where of [
        {},
        { placeId: ours.bay, containerId: cart.id },
        { placeId: null },
        { containerId: null },
      ])
        await refused(() => transfer(hose.id, where), 400, INVALID);

      // --- What a cart is: a live asset of Material Mayor of the organization.
      const plain = await make("P-1", {
        categoryId: ours.minor,
        placeId: ours.bay,
      });
      const foreign = await make(
        "F-1",
        {
          categoryId: theirs.mayor,
          placeId: theirs.bay,
        },
        theirKeeper,
        theirs.id,
      );
      for (const [container, status] of [
        [plain.id, 409],
        [foreign.id, 404],
        ["00000000-0000-4000-8000-000000000000", 404],
      ])
        await refused(
          () => asset("", "POST", keeper, fields({ containerId: container })),
          status,
        );
      // A cart inside a cart, or Material Mayor in one, is refused whichever
      // way it is asked for.
      const other = await cartIn("C-2");
      await refused(
        () =>
          asset(
            "",
            "POST",
            keeper,
            fields({ categoryId: ours.mayor, containerId: cart.id }),
          ),
        409,
      );
      await refused(() => transfer(other.id, { containerId: cart.id }), 409);
      await refused(
        () => asset(`/${hose.id}`, "PATCH", keeper, { categoryId: ours.mayor }),
        409,
      );
      // And a cart that is retired holds nothing more.
      const retired = await cartIn("C-3");
      await answers(
        await asset(`/${retired.id}/decommission`, "POST", keeper, {
          decommissionedOn: day(),
          decommissionReason: REASON,
        }),
        200,
      );
      await refused(
        () => asset("", "POST", keeper, fields({ containerId: retired.id })),
        409,
      );
      // Only who manages the inventory creates things inside carts, and only who
      // records movements puts them there.
      await nothingChanged(async () => {
        await answers(
          await asset("", "POST", reader, fields({ containerId: cart.id })),
          403,
        );
        await answers(
          await transfer(plain.id, { containerId: cart.id }, reader),
          403,
        );
        await answers(
          await transfer(plain.id, { containerId: cart.id }, theirKeeper),
          // Another organization's member does not learn that it exists.
          404,
        );
      });

      // --- A cart with contents is kept as it is until it is emptied.
      const nothing = () => ({
        decommissionedOn: day(),
        decommissionReason: REASON,
      });
      await refused(
        () => asset(`/${cart.id}/decommission`, "POST", keeper, nothing()),
        409,
      );
      await refused(() => asset(`/${cart.id}`, "DELETE", keeper), 409);
      // Changing the category of a cart that has contents to one that is not
      // Material Mayor is refused; to another of Material Mayor it is not.
      await refused(
        () => asset(`/${cart.id}`, "PATCH", keeper, { categoryId: ours.minor }),
        409,
        "A cart with contents must stay Material Mayor",
      );
      // The category of a cart that has contents stays Material Mayor, and
      // that of what is inside never becomes it.
      await refused(
        () =>
          send("PATCH", `categories/${ours.mayor}`, keeper, {
            group: "MaterialMenor",
          }),
        409,
        "A category of carts with contents must stay Material Mayor",
      );
      await refused(
        () =>
          send("PATCH", `categories/${ours.minor}`, keeper, {
            group: "MaterialMayor",
          }),
        409,
        "A category of assets inside carts cannot be Material Mayor",
      );
      // A rename is not a change of group.
      await answers(
        await send("PATCH", `categories/${ours.mayor}`, keeper, {
          name: "Carro bomba",
        }),
        200,
      );

      // --- A baja takes what is inside out of the cart, to its place.
      const released = await answers(
        await asset(`/${hose.id}/decommission`, "POST", keeper, nothing()),
        200,
      );
      assert.equal(released.asset.state, "DE_BAJA");
      assert.equal(released.asset.containerId, null);
      assert.equal(released.asset.placeId, ours.yard);
      const kept = await stored(hose.id);
      assert.equal(kept.containerId, null);
      assert.equal(kept.placeId, ours.yard);
      assert.deepEqual((await auditOf(db, hose.id)).at(-1), {
        organizationId: organization,
        actorAccountId: keeper.id,
        action: "asset.decommissioned",
        entityType: "Asset",
        before: { state: "OPERATIVO", containerId: cart.id },
        after: {
          state: "DE_BAJA",
          ...nothing(),
          containerId: null,
          placeId: ours.yard,
        },
      });
      assert.deepEqual(await codes({ containerId: cart.id }), []);
      // Emptied, the cart is retired or deleted as any asset, and its category
      // can change its group.
      await answers(
        await send("PATCH", `categories/${ours.mayor}`, keeper, {
          group: "MaterialMenor",
        }),
        200,
      );
      await answers(
        await send("PATCH", `categories/${ours.mayor}`, keeper, {
          group: "MaterialMayor",
        }),
        200,
      );
      await answers(
        await asset(`/${cart.id}/decommission`, "POST", keeper, nothing()),
        200,
      );

      // --- Taking something out of a cart, or deleting it, empties the cart.
      const second = await cartIn("C-4");
      const wrench = await into("W-1", second.id);
      await answers(await transfer(wrench.id, { placeId: ours.bay }), 201);
      const freed = await stored(wrench.id);
      assert.deepEqual([freed.placeId, freed.containerId], [ours.bay, null]);
      const third = await cartIn("C-5");
      const tool = await into("W-2", third.id);
      await refused(() => asset(`/${third.id}`, "DELETE", keeper), 409);
      await answers(await asset(`/${tool.id}`, "DELETE", keeper), 200);
      await answers(await asset(`/${third.id}`, "DELETE", keeper), 200);
      assert.deepEqual(await codes({ q: "W-2" }), []);

      // --- Held inside the first request's transaction, the other finds what
      // it left, so no cart is retired, deleted or regrouped under its contents
      // and nothing is put into a cart that has stopped being one. The
      // database's own rules look at other rows and do not lock, so this is the
      // application's work.
      const invariant = async () => {
        const [{ broken }] = await db.$queryRaw`
          SELECT count(*)::int AS broken
          FROM "Asset" content
          JOIN "Asset" holder ON holder."organizationId" = content."organizationId"
            AND holder."id" = content."containerId"
          JOIN "Category" kind ON kind."organizationId" = holder."organizationId"
            AND kind."id" = holder."categoryId"
          WHERE content."deletedAt" IS NULL
            AND (holder."state" = 'DE_BAJA' OR holder."deletedAt" IS NOT NULL
              OR kind."group" <> 'MaterialMayor')
        `;
        assert.equal(broken, 0);
      };
      const raced = await cartIn("R-1");
      assert.deepEqual(
        await overlap(
          db,
          () => asset(`/${raced.id}/decommission`, "POST", keeper, nothing()),
          () =>
            asset(
              "",
              "POST",
              keeper,
              fields({ code: "R-2", containerId: raced.id }),
            ),
        ),
        [200, 409],
      );
      await invariant();
      const racing = await cartIn("R-3");
      assert.deepEqual(
        await overlap(
          db,
          () =>
            asset(
              "",
              "POST",
              keeper,
              fields({ code: "R-4", containerId: racing.id }),
            ),
          () => asset(`/${racing.id}/decommission`, "POST", keeper, nothing()),
          () => asset(`/${racing.id}`, "DELETE", keeper),
          () =>
            asset(`/${racing.id}`, "PATCH", keeper, { categoryId: ours.minor }),
        ),
        [201, 409, 409, 409],
      );
      await invariant();
      // The same for the category the cart is of.
      const regrouped = await cartIn("R-5", ours.bay, ours.spare);
      assert.deepEqual(
        await overlap(
          db,
          () =>
            send("PATCH", `categories/${ours.spare}`, keeper, {
              group: "MaterialMenor",
            }),
          () =>
            asset(
              "",
              "POST",
              keeper,
              fields({ code: "R-6", containerId: regrouped.id }),
            ),
        ),
        [200, 409],
      );
      await invariant();
    });
    console.log("PASS asset carts");
    process.exitCode = 0;
  } finally {
    await db.$disconnect();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
