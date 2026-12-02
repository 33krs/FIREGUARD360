if (process.env.FIREGUARD_TEST_ISOLATED !== "1") {
  throw new Error("An explicitly isolated test database is required");
}
// Fail unless the last line is reached: an event loop that empties early would
// otherwise exit as a success.
process.exitCode = 1;
// Carts (S1, S3, S4): pages of a place filter that finds what is inside carts,
// and what the new fields do with every odd shape of value.
const console = require("node:console");
const assert = require("node:assert/strict");
const path = require("node:path");
const { answers, newMember, withApp } = require("./inventory-http.cjs");
const root = process.env.RUNTIME_DIR;
const { createDatabaseClient } = require(path.join(root, "common/database.js"));

(async () => {
  const db = createDatabaseClient(process.env.DATABASE_URL);
  try {
    const { id: organization } = await db.organization.create({
      data: { name: "carts-shapes" },
    });
    const added = async (table, data) =>
      (
        await db[table].create({
          data: { organizationId: organization, ...data },
        })
      ).id;
    const mayor = await added("category", {
      group: "MaterialMayor",
      name: "carro",
      nameKey: "carro",
    });
    const minor = await added("category", {
      group: "MaterialMenor",
      name: "pitón",
      nameKey: "pitón",
    });
    const room = await added("place", { name: "sala", nameKey: "sala" });
    const annex = await added("place", {
      name: "anexo",
      nameKey: "anexo",
      parentId: room,
    });
    const keeper = await newMember(db, organization, "EncargadoMaterial");

    await withApp(async (call) => {
      const send = (method, route, body) =>
        call(method, `/organizations/${organization}/assets${route}`, {
          cookie: keeper.cookie,
          body,
        });
      const create = async (code, fields) =>
        (
          await answers(
            await send("POST", "", {
              code,
              name: code,
              state: "OPERATIVO",
              ...fields,
            }),
            201,
          )
        ).asset;
      const carts = [
        await create("C-1", { categoryId: mayor, placeId: room }),
        await create("C-2", { categoryId: mayor, placeId: annex }),
      ];
      for (let n = 0; n < 60; n++)
        await create(`H-${n}`, {
          categoryId: minor,
          containerId: carts[n % 2].id,
        });
      for (let n = 0; n < 20; n++)
        await create(`L-${n}`, { categoryId: minor, placeId: room });

      // --- Every page of a place filter: each asset once, and the carts of the page.
      const seen = [];
      let cursor;
      do {
        const page = await answers(
          await send(
            "GET",
            `?placeId=${room}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`,
          ),
          200,
        );
        const held = new Set(page.assets.flatMap((a) => a.containerId ?? []));
        assert.deepEqual(
          new Set(page.containers.map(({ id }) => id)),
          held,
          "the containers are the carts of the page",
        );
        seen.push(...page.assets.map(({ code }) => code));
        cursor = page.nextCursor;
      } while (cursor);
      assert.equal(seen.length, 82, "2 carts, 60 inside them and 20 loose");
      assert.equal(new Set(seen).size, seen.length, "no asset twice");

      // --- Odd values are refused, not answered with a failure, and change nothing.
      const rows = async () => ({
        assets: await db.asset.findMany({ orderBy: { id: "asc" } }),
        events: await db.auditEvent.findMany({ orderBy: { id: "asc" } }),
      });
      const before = await rows();
      const odd = [[], {}, true, 0, "", " ", `  ${carts[0].id}  `, ["a"], "x"];
      let attempt = 0;
      for (const value of odd)
        for (const field of ["containerId", "placeId"]) {
          const code = `Z-${attempt++}`;
          const base = {
            code,
            name: code,
            categoryId: minor,
            state: "OPERATIVO",
          };
          for (const response of [
            await send("POST", "", { ...base, [field]: value }),
            await send("PATCH", `/${carts[0].id}`, {
              [field]: value,
            }),
            await send(
              "GET",
              `?${field}=${encodeURIComponent(JSON.stringify(value))}`,
            ),
          ])
            assert.ok(
              response.status < 500 && response.status >= 400,
              `${field}=${JSON.stringify(value)} answered ${response.status}`,
            );
        }
      assert.deepEqual(await rows(), before);
    });
    console.log("PASS asset carts shapes");
    process.exitCode = 0;
  } finally {
    await db.$disconnect();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
