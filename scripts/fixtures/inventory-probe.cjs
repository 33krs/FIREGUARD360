if (process.env.FIREGUARD_TEST_ISOLATED !== "1") {
  throw new Error("An explicitly isolated test database is required");
}
// Fail unless the last line is reached: an event loop that empties early would
// otherwise exit as a success.
process.exitCode = 1;
// Categories and places over HTTP and in the database. The API under test
// connects as the user row-level security restricts; the owner prepares and
// inspects.
const console = require("node:console");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const path = require("node:path");
const { setTimeout: sleep } = require("node:timers/promises");
const root = process.env.RUNTIME_DIR;
const { createApp } = require(path.join(root, "app.js"));
const { createDatabaseClient } = require(path.join(root, "common/database.js"));
const { createSession } = require(
  path.join(root, "modules/identidad/aplicacion/session-service.js"),
);

const ORIGIN = "https://app.example.test";
const CATEGORY_TAKEN = "A category with that name already exists";
const PLACE_TAKEN = "A place with that name already exists there";
const CYCLE = "A place cannot be moved inside itself";
/** Half an emoji, a lone surrogate and a name with nothing to see. */
const UNUSABLE = ["Casa \u{1F692}".slice(0, 6), "\ud800", "\u200b"];

async function withApp(use) {
  process.env.APP_PUBLIC_URL = `${ORIGIN}/`;
  process.env.TRUSTED_PROXIES = "127.0.0.1";
  const app = await createApp();
  await app.listen(0, "127.0.0.1");
  const api = `http://127.0.0.1:${app.getHttpServer().address().port}/api/v1`;
  const call = (
    method,
    route,
    { cookie, origin = ORIGIN, body, type = "application/json" } = {},
  ) =>
    globalThis.fetch(`${api}${route}`, {
      method,
      headers: {
        ...(origin && { origin }),
        ...(cookie && { cookie }),
        ...(body !== undefined && { "content-type": type }),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  try {
    await use(call);
  } finally {
    await app.close();
  }
}

/** Run with one statement slowed or broken by a database trigger. */
async function withTrigger(db, { table, body }, run) {
  await db.$executeRawUnsafe(
    `CREATE FUNCTION injected() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN ${body} END; $$`,
  );
  await db.$executeRawUnsafe(
    `CREATE TRIGGER injected BEFORE INSERT ON "${table}" FOR EACH ROW EXECUTE FUNCTION injected()`,
  );
  try {
    return await run();
  } finally {
    await db.$executeRawUnsafe(`DROP TRIGGER injected ON "${table}"`);
    await db.$executeRawUnsafe(`DROP FUNCTION injected()`);
  }
}

/**
 * Send the second request while the first one is still inside its transaction,
 * held there by a slow insert of its audit record, its last write.
 */
const overlap = (db, first, second) =>
  withTrigger(
    db,
    { table: "AuditEvent", body: "PERFORM pg_sleep(2); RETURN NEW;" },
    async () => {
      const running = first();
      await sleep(500);
      const responses = await Promise.all([running, second()]);
      return responses.map((response) => response.status);
    },
  );

(async () => {
  const db = createDatabaseClient(process.env.DATABASE_URL);
  try {
    const newOrganization = async (name) =>
      (await db.organization.create({ data: { name } })).id;
    const organization = await newOrganization("inventory");
    const other = await newOrganization("inventory-other");
    const member = async (role, organizationId = organization) => {
      const account = await db.account.create({
        data: { emailCanonical: `${randomUUID()}@example.test` },
      });
      await db.user.create({
        data: { organizationId, accountId: account.id, role },
      });
      const token = await createSession(db, account.id);
      return { id: account.id, cookie: `session=${token}` };
    };
    const admin = await member("Administrador");
    const keeper = await member("EncargadoMaterial");
    const operator = await member("Operador");
    const reader = await member("Consulta");
    const stranger = await member("Administrador", other);

    const base = (organizationId = organization) =>
      `/organizations/${organizationId}`;
    const rows = async () => ({
      categories: await db.category.findMany({ orderBy: { id: "asc" } }),
      places: await db.place.findMany({ orderBy: { id: "asc" } }),
      events: await db.auditEvent.findMany({ orderBy: { id: "asc" } }),
    });
    const nothingChanged = async (use) => {
      const before = await rows();
      await use();
      assert.deepEqual(await rows(), before);
    };
    const events = async (entityId) =>
      (
        await db.auditEvent.findMany({
          where: { entityId },
          orderBy: { createdAt: "asc" },
        })
      ).map(
        ({
          organizationId,
          actorAccountId,
          action,
          entityType,
          before,
          after,
        }) => ({
          organizationId,
          actorAccountId,
          action,
          entityType,
          before,
          after,
        }),
      );
    const answers = async (response, status, message) => {
      const body = await response.json();
      assert.equal(response.status, status, JSON.stringify(body));
      if (message) assert.equal(body.message, message);
      return body;
    };

    await withApp(async (call) => {
      const send = (
        method,
        route,
        body,
        { who = keeper, organizationId = organization, ...options } = {},
      ) =>
        call(method, `${base(organizationId)}/${route}`, {
          cookie: who?.cookie,
          body,
          ...options,
        });
      const list = async (kind, options) =>
        (await answers(await send("GET", kind, undefined, options), 200))[kind];

      // Reading needs `read`; changing needs `inventory:manage`.
      const area = { group: "MaterialMenor", name: "Escala manual" };
      for (const kind of ["categories", "places"]) {
        for (const who of [admin, keeper, operator, reader])
          assert.deepEqual(await list(kind, { who }), []);
        await answers(
          await send("GET", kind, undefined, { who: stranger }),
          404,
        );
        await answers(await send("GET", kind, undefined, { who: null }), 403);
      }
      await nothingChanged(async () => {
        for (const [route, body] of [
          ["categories", area],
          ["places", { name: "Cuartel" }],
        ]) {
          for (const who of [operator, reader, null])
            await answers(await send("POST", route, body, { who }), 403);
          await answers(
            await send("POST", route, body, { who: stranger }),
            404,
          );
          for (const origin of [null, "https://evil.example.test"])
            await answers(await send("POST", route, body, { origin }), 403);
          await answers(
            await send("POST", route, body, { type: "text/plain" }),
            415,
          );
          await answers(
            await send("POST", route, { ...body, name: "two\nlines" }),
            400,
            "Invalid request",
          );
          await answers(
            await send("POST", route, { ...body, name: "x".repeat(101) }),
            400,
          );
          for (const name of UNUSABLE)
            await answers(
              await send("POST", route, { ...body, name }),
              400,
              "Invalid request",
            );
        }
        await answers(
          await send("POST", "categories", { ...area, group: "Otro" }),
          400,
        );
      });

      // Categories: create, rename, regroup, and one name per organization.
      const { category } = await answers(
        await send("POST", "categories", {
          group: "EppEra",
          name: "  Máscara ",
          organizationId: other,
        }),
        201,
      );
      assert.deepEqual(category, {
        id: category.id,
        group: "EppEra",
        name: "Máscara",
      });
      assert.deepEqual(
        await db.category.findUniqueOrThrow({ where: { id: category.id } }),
        {
          ...category,
          organizationId: organization,
          nameKey: "máscara",
        },
      );
      const record = (
        action,
        entityType,
        after,
        before = null,
        who = keeper,
      ) => ({
        organizationId: organization,
        actorAccountId: who.id,
        action,
        entityType,
        before,
        after,
      });
      assert.deepEqual(await events(category.id), [
        record("category.created", "Category", {
          name: "Máscara",
          group: "EppEra",
        }),
      ]);
      const second = (
        await answers(
          await send(
            "POST",
            "categories",
            { group: "MaterialMayor", name: "Vehículo" },
            { who: admin },
          ),
          201,
        )
      ).category;
      await nothingChanged(async () => {
        for (const name of ["Máscara", "MÁSCARA", " máscara "])
          await answers(
            await send("POST", "categories", {
              group: "MaterialMenor",
              name,
            }),
            409,
            CATEGORY_TAKEN,
          );
        await answers(
          await send("PATCH", `categories/${second.id}`, {
            name: "máscara",
          }),
          409,
          CATEGORY_TAKEN,
        );
        for (const name of UNUSABLE)
          await answers(
            await send("PATCH", `categories/${category.id}`, { name }),
            400,
            "Invalid request",
          );
        for (const body of [{}, { group: "Otro" }, { name: " " }])
          await answers(
            await send("PATCH", `categories/${category.id}`, body),
            400,
          );
        for (const id of [randomUUID(), "nope"])
          await answers(
            await send("PATCH", `categories/${id}`, { name: "Otra" }),
            404,
          );
        // What it already has: accepted, and nothing to record.
        await answers(
          await send("PATCH", `categories/${category.id}`, {
            name: "Máscara",
            group: "EppEra",
          }),
          200,
        );
        for (const who of [operator, reader])
          await answers(
            await send(
              "PATCH",
              `categories/${category.id}`,
              { name: "Otra" },
              { who },
            ),
            403,
          );
        await answers(
          await send(
            "PATCH",
            `categories/${category.id}`,
            { name: "Otra" },
            { origin: null },
          ),
          403,
        );
      });
      assert.deepEqual(
        await answers(
          await send("PATCH", `categories/${category.id}`, {
            name: "Máscara completa",
            group: "MaterialMenor",
          }),
          200,
        ),
        {
          category: {
            id: category.id,
            group: "MaterialMenor",
            name: "Máscara completa",
          },
        },
      );
      assert.deepEqual((await events(category.id)).slice(1), [
        record(
          "category.updated",
          "Category",
          { name: "Máscara completa", group: "MaterialMenor" },
          { name: "Máscara", group: "EppEra" },
        ),
      ]);
      // By group, in the order the groups are declared, then by name.
      assert.deepEqual(
        (await list("categories", { who: reader })).map(({ name }) => name),
        ["Vehículo", "Máscara completa"],
      );
      // Another organization may use the same name, and sees only its own.
      const foreign = (
        await answers(
          await send(
            "POST",
            "categories",
            { group: "EppEra", name: "Vehículo" },
            { who: stranger, organizationId: other },
          ),
          201,
        )
      ).category;
      assert.deepEqual(
        await list("categories", { who: stranger, organizationId: other }),
        [foreign],
      );
      await nothingChanged(async () => {
        await answers(
          await send("PATCH", `categories/${foreign.id}`, { name: "Mía" }),
          404,
        );
      });

      // Places: a tree.
      const add = async (name, parentId, options) =>
        (
          await answers(
            await send("POST", "places", { name, parentId }, options),
            201,
          )
        ).place;
      const station = await add(" Cuartel ");
      assert.deepEqual(station, {
        id: station.id,
        parentId: null,
        name: "Cuartel",
      });
      const store = await add("Bodega", station.id);
      const shelf = await add("Estante", store.id);
      const truck = await add("Carro", null);
      assert.deepEqual(await events(store.id), [
        record("place.created", "Place", {
          name: "Bodega",
          parentId: station.id,
        }),
      ]);
      const abroad = await add("Cuartel", null, {
        who: stranger,
        organizationId: other,
      });
      assert.deepEqual(
        (await list("places", { who: reader })).map(({ name }) => name),
        ["Bodega", "Carro", "Cuartel", "Estante"],
      );
      assert.deepEqual(
        await list("places", { who: stranger, organizationId: other }),
        [abroad],
      );

      const move = (place, body, options) =>
        send("PATCH", `places/${place.id}`, body, options);
      await nothingChanged(async () => {
        // Sibling names, roots included.
        for (const [name, parentId] of [
          ["CUARTEL", null],
          ["bodega", station.id],
        ])
          await answers(
            await send("POST", "places", { name, parentId }),
            409,
            PLACE_TAKEN,
          );
        await answers(await move(truck, { name: "cuartel" }), 409, PLACE_TAKEN);
        // Never inside itself, however deep.
        for (const [place, under] of [
          [station, station],
          [station, store],
          [station, shelf],
          [store, shelf],
        ])
          await answers(await move(place, { parentId: under.id }), 409, CYCLE);
        // A parent of another organization does not exist here, and neither
        // does its place.
        for (const parentId of [abroad.id, randomUUID()]) {
          await answers(
            await send("POST", "places", { name: "Nuevo", parentId }),
            404,
          );
          await answers(await move(truck, { parentId }), 404);
        }
        await answers(await move(abroad, { name: "Mío" }), 404);
        for (const name of UNUSABLE)
          await answers(await move(truck, { name }), 400, "Invalid request");
        await answers(await move(truck, {}), 400);
        await answers(await move(truck, { parentId: "nope" }), 400);
        await answers(await move(truck, { name: "Carro" }), 200);
        for (const who of [operator, reader])
          await answers(await move(truck, { name: "Otro" }, { who }), 403);
        await answers(
          await move(truck, { name: "Otro" }, { type: "text/plain" }),
          415,
        );
      });
      // The same name under another parent is fine.
      await add("Bodega", truck.id);
      // Stored composed and with single spaces, and compared that way.
      const room = await add("  Sala\u00a0\u00a0 de ma\u0301quinas ", null);
      assert.equal(room.name, "Sala de m\u00e1quinas");
      await add("T\u0308", room.id);
      for (const [name, parentId] of [
        ["SALA DE M\u00c1QUINAS", null],
        ["\u1e97", room.id],
      ])
        await answers(
          await send("POST", "places", { name, parentId }),
          409,
          PLACE_TAKEN,
        );

      assert.deepEqual(
        await answers(await move(shelf, { parentId: null }), 200),
        {
          place: { id: shelf.id, parentId: null, name: "Estante" },
        },
      );
      await answers(
        await move(shelf, { parentId: truck.id, name: "Repisa" }),
        200,
      );
      const updated = (before, after) =>
        record(
          "place.updated",
          "Place",
          { name: after[0], parentId: after[1] },
          { name: before[0], parentId: before[1] },
        );
      assert.deepEqual((await events(shelf.id)).slice(1), [
        updated(["Estante", store.id], ["Estante", null]),
        updated(["Estante", null], ["Repisa", truck.id]),
      ]);

      // Two moves that are each harmless would together close a cycle: the
      // second one waits and then sees the first.
      const left = await add("Ala izquierda", null);
      const right = await add("Ala derecha", null);
      assert.deepEqual(
        await overlap(
          db,
          () => move(left, { parentId: right.id }),
          () => move(right, { parentId: left.id }),
        ),
        [200, 409],
      );
      const parentOf = async ({ id }) =>
        (await db.place.findUniqueOrThrow({ where: { id } })).parentId;
      assert.equal(await parentOf(left), right.id);
      assert.equal(await parentOf(right), null);
      // The same for two requests for one name.
      assert.deepEqual(
        await overlap(
          db,
          () => send("POST", "places", { name: "Patio" }),
          () => send("POST", "places", { name: "patio" }),
        ),
        [201, 409],
      );
      assert.deepEqual(
        await overlap(
          db,
          () =>
            send("POST", "categories", { group: "EppEra", name: "Linterna" }),
          () =>
            send("POST", "categories", { group: "EppEra", name: "linterna" }),
        ),
        [201, 409],
      );

      // The guard answers before the organization is locked: whoever stops
      // being allowed meanwhile cannot finish the change.
      const whileLocked = async (meanwhile, request) => {
        let pending;
        await db.$transaction(
          async (tx) => {
            await tx.$queryRaw`
              SELECT id FROM "Organization"
              WHERE id = ${organization}::uuid FOR NO KEY UPDATE
            `;
            pending = request();
            // Until the request, past the guard, waits for the lock.
            const deadline = Date.now() + 3000;
            for (;;) {
              const [{ waiting }] = await db.$queryRaw`
                SELECT count(*)::int AS waiting FROM pg_stat_activity
                WHERE wait_event_type = 'Lock'
              `;
              if (waiting > 0) break;
              assert.ok(Date.now() < deadline, "nothing waited for the lock");
              await sleep(20);
            }
            await meanwhile(tx);
          },
          { timeout: 10000 },
        );
        return pending;
      };
      const demote = (tx, accountId) =>
        tx.user.updateMany({
          where: { organizationId: organization, accountId },
          data: { role: "Consulta" },
        });
      const remove = (tx, accountId) =>
        tx.user.deleteMany({
          where: { organizationId: organization, accountId },
        });
      for (const [method, route, body] of [
        ["POST", "categories", { group: "EppEra", name: "Hacha" }],
        ["PATCH", `categories/${category.id}`, { name: "Visor" }],
        ["POST", "places", { name: "Altillo" }],
        ["PATCH", `places/${truck.id}`, { name: "Otro carro" }],
      ])
        for (const lose of [demote, remove]) {
          const actor = await member("EncargadoMaterial");
          await nothingChanged(async () =>
            answers(
              await whileLocked(
                (tx) => lose(tx, actor.id),
                () => send(method, route, body, { who: actor }),
              ),
              403,
            ),
          );
        }
      // Waiting alone refuses nobody, and nor does another role that may.
      const promoted = await member("EncargadoMaterial");
      await answers(
        await whileLocked(
          (tx) =>
            tx.user.updateMany({
              where: { organizationId: organization, accountId: promoted.id },
              data: { role: "Administrador" },
            }),
          () => send("POST", "places", { name: "Altillo" }, { who: promoted }),
        ),
        201,
      );

      // The change and its record are written together or not at all.
      await withTrigger(
        db,
        { table: "AuditEvent", body: "RAISE EXCEPTION 'probe';" },
        () =>
          nothingChanged(async () => {
            for (const response of [
              await send("POST", "categories", {
                group: "EppEra",
                name: "Guantes",
              }),
              await send("PATCH", `categories/${category.id}`, {
                name: "Visor",
              }),
              await send("POST", "places", { name: "Sala" }),
              await move(truck, { parentId: station.id }),
            ])
              assert.equal(response.status, 500);
          }),
      );
    });

    // The database itself holds the rules, whoever writes.
    const station = await db.place.findFirstOrThrow({
      where: { organizationId: organization, parentId: null, name: "Cuartel" },
    });
    const abroad = await db.place.findFirstOrThrow({
      where: { organizationId: other },
    });
    const insertPlace = (parentId, nameKey) =>
      db.$executeRaw`
        INSERT INTO "Place" (id, "organizationId", "parentId", name, "nameKey")
        VALUES (gen_random_uuid(), ${organization}::uuid, ${parentId}::uuid,
          ${nameKey}, ${nameKey})
      `;
    await nothingChanged(async () => {
      await assert.rejects(insertPlace(null, "cuartel"), /Place_root_name_key/);
      await assert.rejects(
        insertPlace(station.id, "bodega"),
        /Place_organizationId_parentId_nameKey_key|\("organizationId", "parentId", "nameKey"\)/,
      );
      await assert.rejects(
        insertPlace(abroad.id, "prestada"),
        /Place_organizationId_parentId_fkey/,
      );
      await assert.rejects(
        db.$executeRaw`
          INSERT INTO "Category" (id, "organizationId", "group", name, "nameKey")
          VALUES (gen_random_uuid(), ${organization}::uuid, 'EppEra',
            'VEHÍCULO', 'vehículo')
        `,
        /Category_organizationId_nameKey_key|\("organizationId", "nameKey"\)/,
      );
    });
    console.log("PASS categories and places");
    process.exitCode = 0;
  } finally {
    await db.$disconnect();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
