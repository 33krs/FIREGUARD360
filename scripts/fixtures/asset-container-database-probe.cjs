if (process.env.FIREGUARD_TEST_ISOLATED !== "1") {
  throw new Error("An explicitly isolated test database is required");
}
// Fail unless the last line is reached: an event loop that empties early would
// otherwise exit as a success.
process.exitCode = 1;
// What the database itself holds about carts (S1, S2, S5, S6, S9): the place or
// the cart and never both, a cart that is a live Material Mayor asset, what is
// inside it not being one, and a cart with contents that stays what it is. The
// owner meets the constraints and the triggers; the API's user, restricted by
// row-level security, may change the new column.
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const path = require("node:path");
const console = require("node:console");
const root = process.env.RUNTIME_DIR;
const { createDatabaseClient } = require(path.join(root, "common/database.js"));

const quote = (value) => (value === null ? "NULL" : `'${value}'`);

(async () => {
  const db = createDatabaseClient(process.env.DATABASE_URL);
  try {
    const [a, b] = [randomUUID(), randomUUID()];
    for (const id of [a, b])
      await db.organization.create({ data: { id, name: `carts db ${id}` } });
    const category = async (organizationId, group) => {
      const id = randomUUID();
      await db.$executeRawUnsafe(
        `INSERT INTO "Category" ("id","organizationId","group","name","nameKey")
         VALUES ('${id}','${organizationId}','${group}','C ${id}','c ${id}')`,
      );
      return id;
    };
    const place = async (organizationId) => {
      const id = randomUUID();
      await db.$executeRawUnsafe(
        `INSERT INTO "Place" ("id","organizationId","name","nameKey")
         VALUES ('${id}','${organizationId}','P ${id}','p ${id}')`,
      );
      return id;
    };
    /** The statement that registers an asset, as the API's columns say it. */
    const insert = ({
      id = randomUUID(),
      organizationId,
      categoryId,
      placeId = null,
      containerId = null,
      retired = false,
    }) =>
      `INSERT INTO "Asset" ("id","organizationId","code","codeKey","name","categoryId","placeId","containerId","state","qrToken"${retired ? ',"decommissionedOn","decommissionReason"' : ""})
       VALUES ('${id}','${organizationId}','A ${id}','a ${id}','N','${categoryId}',${quote(placeId)},${quote(containerId)},'${retired ? "DE_BAJA" : "OPERATIVO"}','${randomUUID()}'${retired ? ",'2026-01-01','Retirado'" : ""})`;
    const put = async (asset) => {
      const id = asset.id ?? randomUUID();
      await db.$executeRawUnsafe(insert({ ...asset, id }));
      return id;
    };
    const run = (statement) => db.$executeRawUnsafe(statement);
    const refuses = (statement, pattern) =>
      assert.rejects(run(statement), pattern, statement);

    const [mayor, menor, epp] = await Promise.all(
      ["MaterialMayor", "MaterialMenor", "EppEra"].map((group) =>
        category(a, group),
      ),
    );
    const mayorOfB = await category(b, "MaterialMayor");
    const menorOfB = await category(b, "MaterialMenor");
    const [bay, yard] = [await place(a), await place(a)];
    const bayOfB = await place(b);

    // S1: in a place or inside a cart, never both and never neither.
    const cart = await put({
      organizationId: a,
      categoryId: mayor,
      placeId: bay,
    });
    await refuses(
      insert({ organizationId: a, categoryId: menor }),
      /Asset_place_or_container_check/,
    );
    await refuses(
      insert({
        organizationId: a,
        categoryId: menor,
        placeId: bay,
        containerId: cart,
      }),
      /Asset_place_or_container_check/,
    );
    const hose = await put({
      organizationId: a,
      categoryId: menor,
      containerId: cart,
    });
    // An asset that was in a place can be put inside the cart, and taken out.
    const mask = await put({
      organizationId: a,
      categoryId: epp,
      placeId: yard,
    });
    await run(
      `UPDATE "Asset" SET "placeId" = NULL, "containerId" = '${cart}' WHERE "id" = '${mask}'`,
    );
    await run(
      `UPDATE "Asset" SET "containerId" = NULL, "placeId" = '${yard}' WHERE "id" = '${mask}'`,
    );
    await refuses(
      `UPDATE "Asset" SET "containerId" = '${cart}' WHERE "id" = '${mask}'`,
      /Asset_place_or_container_check/,
    );
    // The constraints are in the catalog, with the foreign key of the cart.
    const constraints = (
      await db.$queryRawUnsafe(
        `SELECT conname FROM pg_constraint WHERE conrelid = '"Asset"'::regclass`,
      )
    ).map(({ conname }) => conname);
    for (const name of [
      "Asset_place_or_container_check",
      "Asset_retired_not_in_cart_check",
      "Asset_organizationId_containerId_fkey",
    ])
      assert.ok(constraints.includes(name), name);

    // S2: the cart is a live Material Mayor asset of the same organization.
    const notCart = await put({
      organizationId: a,
      categoryId: menor,
      placeId: bay,
    });
    const retiredCart = await put({
      organizationId: a,
      categoryId: mayor,
      placeId: bay,
      retired: true,
    });
    const deletedCart = await put({
      organizationId: a,
      categoryId: mayor,
      placeId: bay,
    });
    await run(
      `UPDATE "Asset" SET "deletedAt" = now() WHERE "id" = '${deletedCart}'`,
    );
    const cartOfB = await put({
      organizationId: b,
      categoryId: mayorOfB,
      placeId: bayOfB,
    });
    const NOT_A_CART = /inside a cart that is a live Material Mayor asset/;
    for (const container of [
      notCart,
      retiredCart,
      deletedCart,
      cartOfB,
      randomUUID(),
    ])
      await refuses(
        insert({
          organizationId: a,
          categoryId: menor,
          containerId: container,
        }),
        NOT_A_CART,
      );
    // What is inside a cart is not Material Mayor, which is also why a cart is
    // never inside another: one level only.
    await refuses(
      insert({ organizationId: a, categoryId: mayor, containerId: cart }),
      /Material Mayor cannot be inside a cart/,
    );
    await refuses(
      `UPDATE "Asset" SET "categoryId" = '${mayor}' WHERE "id" = '${hose}'`,
      /Material Mayor cannot be inside a cart/,
    );
    // Another organization's cart is not reachable, whatever its category is.
    await refuses(
      insert({ organizationId: b, categoryId: menorOfB, containerId: cart }),
      NOT_A_CART,
    );

    // S6: a baja is final, so what is retired is not left inside a cart.
    await refuses(
      `UPDATE "Asset" SET "state" = 'DE_BAJA', "decommissionedOn" = '2026-01-01', "decommissionReason" = 'x' WHERE "id" = '${hose}'`,
      /Asset_retired_not_in_cart_check/,
    );
    // The baja that takes it out, to the cart's place, in the same statement.
    await run(
      `UPDATE "Asset" SET "state" = 'DE_BAJA', "decommissionedOn" = '2026-01-01', "decommissionReason" = 'x', "containerId" = NULL, "placeId" = '${bay}' WHERE "id" = '${hose}'`,
    );

    // S5: a cart with contents stays a cart: not retired, not deleted, not of
    // another group. Contents that were deleted or retired do not hold it.
    const cartWith = await put({
      organizationId: a,
      categoryId: mayor,
      placeId: bay,
    });
    const inside = await put({
      organizationId: a,
      categoryId: menor,
      containerId: cartWith,
    });
    const KEEPS = /cannot stop being a cart, be retired or be deleted/;
    await refuses(
      `UPDATE "Asset" SET "state" = 'DE_BAJA', "decommissionedOn" = '2026-01-01', "decommissionReason" = 'x' WHERE "id" = '${cartWith}'`,
      KEEPS,
    );
    await refuses(
      `UPDATE "Asset" SET "deletedAt" = now() WHERE "id" = '${cartWith}'`,
      KEEPS,
    );
    await refuses(
      `UPDATE "Asset" SET "categoryId" = '${menor}' WHERE "id" = '${cartWith}'`,
      KEEPS,
    );
    // Moving the cart is fine: what is inside has no place of its own.
    await run(
      `UPDATE "Asset" SET "placeId" = '${yard}' WHERE "id" = '${cartWith}'`,
    );
    // Emptied (here, by deleting what was inside), it can be retired.
    await run(
      `UPDATE "Asset" SET "deletedAt" = now() WHERE "id" = '${inside}'`,
    );
    await run(
      `UPDATE "Asset" SET "state" = 'DE_BAJA', "decommissionedOn" = '2026-01-01', "decommissionReason" = 'x' WHERE "id" = '${cartWith}'`,
    );

    // S5: the group of a category cannot be changed under them.
    const cartKind = await category(a, "MaterialMayor");
    const thingKind = await category(a, "MaterialMenor");
    const freeKind = await category(a, "MaterialMenor");
    const cart2 = await put({
      organizationId: a,
      categoryId: cartKind,
      placeId: bay,
    });
    await put({ organizationId: a, categoryId: thingKind, containerId: cart2 });
    await refuses(
      `UPDATE "Category" SET "group" = 'MaterialMenor' WHERE "id" = '${cartKind}'`,
      /must stay Material Mayor/,
    );
    await refuses(
      `UPDATE "Category" SET "group" = 'MaterialMayor' WHERE "id" = '${thingKind}'`,
      /inside carts cannot be Material Mayor/,
    );
    // Neither holds anything: free to change, and to change back.
    await run(
      `UPDATE "Category" SET "group" = 'MaterialMayor' WHERE "id" = '${freeKind}'`,
    );
    await run(
      `UPDATE "Category" SET "group" = 'MaterialMenor' WHERE "id" = '${freeKind}'`,
    );
    // A rename is not a change of group.
    await run(
      `UPDATE "Category" SET "name" = 'Otro', "nameKey" = 'otro' WHERE "id" = '${cartKind}'`,
    );

    // The foreign key does not let a cart leave the table under what it holds.
    await refuses(
      `DELETE FROM "Asset" WHERE "id" = '${cart2}'`,
      /Asset_organizationId_containerId_fkey/,
    );

    // S9: the API's user may move an asset into a cart, and only the columns it
    // could change before, plus this one.
    const privilege = async (column) =>
      (
        await db.$queryRawUnsafe(
          `SELECT has_column_privilege('fireguard_app', '"Asset"', '${column}', 'UPDATE') AS allowed`,
        )
      )[0].allowed;
    assert.equal(await privilege("containerId"), true);
    assert.equal(await privilege("placeId"), true);
    assert.equal(await privilege("organizationId"), false);
    const [{ is_nullable: nullable }] = await db.$queryRawUnsafe(
      `SELECT is_nullable FROM information_schema.columns WHERE table_name = 'Asset' AND column_name = 'placeId'`,
    );
    assert.equal(nullable, "YES");

    console.log("PASS the carts in the database");
    process.exitCode = 0;
  } finally {
    await db.$disconnect();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
