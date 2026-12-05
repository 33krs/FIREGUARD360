if (process.env.FIREGUARD_TEST_ISOLATED !== "1") {
  throw new Error("An explicitly isolated test database is required");
}
// Fail unless the last line is reached: an event loop that empties early would
// otherwise exit as a success.
process.exitCode = 1;
// Movements: requests that overlap never give an asset to two people, never
// retire, delete or move what is held, never repeat an operation, never put
// anything into a cart that stopped being one, and never finish for someone who
// just lost the right (S2, S3, S4, S5, S9). The first request is held inside its
// transaction by a slow audit insert; the others reach the organization's lock
// and see what it left.
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const path = require("node:path");
const console = require("node:console");
const { newMember, overlap, withApp } = require("./inventory-http.cjs");
const root = process.env.RUNTIME_DIR;
const { createDatabaseClient } = require(path.join(root, "common/database.js"));

const REASON = "Dañada en el incendio";
const day = () => new Date().toISOString().slice(0, 10);

(async () => {
  const db = createDatabaseClient(process.env.DATABASE_URL);
  try {
    const { id: organization } = await db.organization.create({
      data: { name: "movements races" },
    });
    const added = async (table, data) =>
      (
        await db[table].create({
          data: { organizationId: organization, ...data },
        })
      ).id;
    const minor = await added("category", {
      group: "MaterialMenor",
      name: "manguera",
      nameKey: "manguera",
    });
    const mayor = await added("category", {
      group: "MaterialMayor",
      name: "carro",
      nameKey: "carro",
    });
    const bay = await added("place", { name: "bodega", nameKey: "bodega" });
    const yard = await added("place", { name: "patio", nameKey: "patio" });
    let last = 0;
    const person = (name) =>
      added("person", {
        name,
        nameKey: name.toLowerCase(),
        // Not valid RUTs checked here: the table only holds their shape.
        rut: `${40000000 + ++last}-${last % 10}`,
      });
    const [ana, bea] = [await person("Ana"), await person("Bea")];
    const admin = await newMember(db, organization, "Administrador");
    const keeper = await newMember(db, organization, "EncargadoMaterial");
    const memberId = async (who) =>
      (
        await db.user.findFirstOrThrow({
          where: { organizationId: organization, accountId: who.id },
        })
      ).id;

    await withApp(async (call) => {
      const send = (method, route, who, body) =>
        call(method, `/organizations/${organization}/${route}`, {
          cookie: who.cookie,
          body,
        });
      let count = 0;
      const make = async (categoryId = minor, extra = {}) => {
        const code = `R-${++count}`;
        const response = await send("POST", "assets", keeper, {
          code,
          name: code,
          categoryId,
          placeId: bay,
          state: "OPERATIVO",
          ...extra,
        });
        assert.equal(response.status, 201);
        return (await response.json()).asset;
      };
      const move = (assetId, body, who = keeper) =>
        send("POST", `assets/${assetId}/movements`, who, {
          operationId: randomUUID(),
          ...body,
        });
      const lend = (assetId, personId, who) =>
        move(assetId, { kind: "assignment", personId }, who);
      const bringBack = (assetId, extra) =>
        move(assetId, { kind: "return", ...extra });
      const shift = (assetId, where) =>
        move(assetId, { kind: "transfer", ...where });
      const retire = (assetId) =>
        send("POST", `assets/${assetId}/decommission`, keeper, {
          decommissionedOn: day(),
          decommissionReason: REASON,
        });
      const open = (assetId) =>
        db.assignment.count({ where: { assetId, closedById: null } });
      const movements = (assetId) => db.movement.count({ where: { assetId } });
      const whereIs = async (id) => {
        const { placeId, containerId } = await db.asset.findUniqueOrThrow({
          where: { id },
        });
        return { placeId, containerId };
      };

      // S2: two assignments of one asset at once, to two people: one holds it.
      for (let round = 0; round < 3; round += 1) {
        const asset = await make();
        const statuses = await Promise.all(
          [ana, bea, ana].map((personId) =>
            lend(asset.id, personId).then((response) => response.status),
          ),
        );
        assert.deepEqual(statuses.sort(), [201, 409, 409]);
        assert.equal(await open(asset.id), 1);
        assert.equal(await movements(asset.id), 1);
      }
      {
        const asset = await make();
        assert.deepEqual(
          await overlap(
            db,
            () => lend(asset.id, ana),
            () => lend(asset.id, bea),
          ),
          [201, 409],
        );
        assert.equal(await open(asset.id), 1);
      }

      // S3: the same operation sent twice at once: one is recorded, the other
      // is answered with it.
      for (let round = 0; round < 3; round += 1) {
        const asset = await make();
        const body = {
          operationId: randomUUID(),
          kind: "assignment",
          personId: ana,
        };
        const responses = await Promise.all(
          [0, 1, 2].map(() =>
            send("POST", `assets/${asset.id}/movements`, keeper, body),
          ),
        );
        assert.deepEqual(
          responses.map((response) => response.status).sort(),
          [200, 200, 201],
        );
        const answers = await Promise.all(responses.map((r) => r.json()));
        assert.equal(
          new Set(answers.map(({ movement }) => movement.id)).size,
          1,
        );
        assert.equal(await movements(asset.id), 1);
        assert.equal(await open(asset.id), 1);
      }
      {
        const asset = await make();
        const body = {
          operationId: randomUUID(),
          kind: "assignment",
          personId: bea,
        };
        const [first, second] = await overlap(
          db,
          () => send("POST", `assets/${asset.id}/movements`, keeper, body),
          () => send("POST", `assets/${asset.id}/movements`, admin, body),
        );
        assert.deepEqual([first, second], [201, 200]);
        assert.equal(await movements(asset.id), 1);
      }

      // S2: two returns of one asset at once: one closes the assignment.
      {
        const asset = await make();
        await lend(asset.id, ana);
        assert.deepEqual(
          await overlap(
            db,
            () => bringBack(asset.id),
            () => bringBack(asset.id, { placeId: yard }),
          ),
          [201, 409],
        );
        assert.equal(await open(asset.id), 0);
        assert.equal(await movements(asset.id), 2);
        assert.deepEqual(await whereIs(asset.id), {
          placeId: bay,
          containerId: null,
        });
      }

      // S5: what is held is not retired, deleted nor moved, whoever is first.
      for (const [name, other] of [
        ["baja", (id) => retire(id)],
        ["deletion", (id) => send("DELETE", `assets/${id}`, keeper)],
        ["transfer", (id) => shift(id, { placeId: yard })],
      ]) {
        const asset = await make();
        assert.deepEqual(
          await overlap(
            db,
            () => lend(asset.id, ana),
            () => other(asset.id),
          ),
          [201, 409],
          name,
        );
        const stored = await db.asset.findUniqueOrThrow({
          where: { id: asset.id },
        });
        assert.equal(stored.state, "OPERATIVO", name);
        assert.equal(stored.deletedAt, null, name);
        assert.equal(stored.placeId, bay, name);
        assert.equal(await open(asset.id), 1, name);
      }
      // And the other way round: what is retired or deleted is not given, and
      // what the transfer moved is given where it is now.
      for (const [name, first, status] of [
        ["baja", (id) => retire(id), 409],
        ["deletion", (id) => send("DELETE", `assets/${id}`, keeper), 404],
      ]) {
        const asset = await make();
        assert.deepEqual(
          await overlap(
            db,
            () => first(asset.id),
            () => lend(asset.id, ana),
          ),
          [200, status],
          name,
        );
        assert.equal(await open(asset.id), 0, name);
        assert.equal(await movements(asset.id), 0, name);
      }
      {
        const asset = await make();
        assert.deepEqual(
          await overlap(
            db,
            () => shift(asset.id, { placeId: yard }),
            () => lend(asset.id, ana),
          ),
          [201, 201],
        );
        assert.deepEqual(await whereIs(asset.id), {
          placeId: yard,
          containerId: null,
        });
        assert.equal(await open(asset.id), 1);
      }

      // The carts: a transfer into a cart and the cart's baja, whoever is first,
      // never leave something inside a cart that is retired.
      const invariant = async () => {
        const [{ broken }] = await db.$queryRaw`
          SELECT count(*)::int AS broken
          FROM "Asset" content
          JOIN "Asset" holder ON holder."organizationId" = content."organizationId"
            AND holder."id" = content."containerId"
          WHERE content."deletedAt" IS NULL
            AND (holder."state" = 'DE_BAJA' OR holder."deletedAt" IS NOT NULL)
        `;
        assert.equal(broken, 0);
      };
      {
        const [cart, hose] = [await make(mayor), await make()];
        assert.deepEqual(
          await overlap(
            db,
            () => shift(hose.id, { containerId: cart.id }),
            () => retire(cart.id),
            () => send("DELETE", `assets/${cart.id}`, keeper),
          ),
          [201, 409, 409],
        );
        await invariant();
        assert.deepEqual(await whereIs(hose.id), {
          placeId: null,
          containerId: cart.id,
        });
      }
      {
        const [cart, hose] = [await make(mayor), await make()];
        assert.deepEqual(
          await overlap(
            db,
            () => retire(cart.id),
            () => shift(hose.id, { containerId: cart.id }),
          ),
          [200, 409],
        );
        await invariant();
        assert.equal(await movements(hose.id), 0);
      }

      // S9.3: an assignment and the change of the asset to Material Mayor, the
      // group of the carts, whoever is first: what is held is never a cart.
      const recategorize = (assetId) =>
        send("PATCH", `assets/${assetId}`, keeper, { categoryId: mayor });
      {
        const asset = await make();
        assert.deepEqual(
          await overlap(
            db,
            () => lend(asset.id, ana),
            () => recategorize(asset.id),
          ),
          [201, 409],
        );
        assert.equal(
          (await db.asset.findUniqueOrThrow({ where: { id: asset.id } }))
            .categoryId,
          minor,
        );
      }
      {
        const asset = await make();
        assert.deepEqual(
          await overlap(
            db,
            () => recategorize(asset.id),
            () => lend(asset.id, ana),
          ),
          [200, 409],
        );
        assert.equal(await open(asset.id), 0);
        assert.equal(await movements(asset.id), 0);
      }

      // S4: a person deactivated while an assignment waits receives nothing.
      {
        const away = await person("Carlos");
        const asset = await make();
        const [changed, given] = await overlap(
          db,
          () => send("PATCH", `people/${away}`, keeper, { active: false }),
          () => lend(asset.id, away),
        );
        assert.deepEqual([changed, given], [200, 409]);
        assert.equal(await open(asset.id), 0);
        assert.equal(await movements(asset.id), 0);
      }

      // S9: whoever lost the right while the request waited cannot finish it.
      for (const change of [
        (id) => send("DELETE", `members/${id}`, admin),
        (id) => send("PATCH", `members/${id}`, admin, { role: "Consulta" }),
      ]) {
        const operator = await newMember(db, organization, "Operador");
        const asset = await make();
        const [changed, recorded] = await overlap(
          db,
          async () => change(await memberId(operator)),
          () => lend(asset.id, ana, operator),
        );
        assert.equal(changed, 200);
        assert.equal(recorded, 403);
        assert.equal(await movements(asset.id), 0);
        assert.equal(await open(asset.id), 0);
      }
    });
    console.log("movements races: ok");
  } finally {
    await db.$disconnect();
  }
  process.exitCode = 0;
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
