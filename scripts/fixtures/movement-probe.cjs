if (process.env.FIREGUARD_TEST_ISOLATED !== "1") {
  throw new Error("An explicitly isolated test database is required");
}
// Fail unless the last line is reached: an event loop that empties early would
// otherwise exit as a success.
process.exitCode = 1;
// The movements of assets over HTTP, against the database: who may record
// them, what each kind does, what refuses it and leaves everything as it was,
// the retries (I-07), the atomicity of a failure (I-06), the history and the
// holdings, and the rules the baja, the deletion and the edit of an asset
// gained.
const console = require("node:console");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const path = require("node:path");
const {
  answers,
  auditOf,
  newMember,
  withApp,
  withTrigger,
} = require("./inventory-http.cjs");
const root = process.env.RUNTIME_DIR;
const { createDatabaseClient } = require(path.join(root, "common/database.js"));

const INVALID = "Invalid request";
const reused = "That operation was already used for another request";
const REASON = "Dañada en el incendio";
const day = (offsetDays = 0) =>
  new Date(Date.now() + offsetDays * 86_400_000).toISOString().slice(0, 10);

(async () => {
  const db = createDatabaseClient(process.env.DATABASE_URL);
  try {
    const newOrganization = async (name) => {
      const { id } = await db.organization.create({ data: { name } });
      const added = async (table, data) =>
        (await db[table].create({ data: { organizationId: id, ...data } })).id;
      return {
        id,
        minor: await added("category", {
          group: "MaterialMenor",
          name: "manguera",
          nameKey: "manguera",
        }),
        mayor: await added("category", {
          group: "MaterialMayor",
          name: "carro",
          nameKey: "carro",
        }),
        other: await added("category", {
          group: "EppEra",
          name: "casco",
          nameKey: "casco",
        }),
        bay: await added("place", { name: "bodega", nameKey: "bodega" }),
        yard: await added("place", { name: "patio", nameKey: "patio" }),
        ana: await added("person", {
          name: "Ana Rojas",
          nameKey: "ana rojas",
          rut: "12345678-5",
        }),
        bea: await added("person", {
          name: "Beatriz Soto",
          nameKey: "beatriz soto",
          rut: "76123451-K",
        }),
        gone: await added("person", {
          name: "Carlos Pérez",
          nameKey: "carlos pérez",
          rut: "11111111-1",
          active: false,
        }),
      };
    };
    const ours = await newOrganization("movements");
    const theirs = await newOrganization("movements-other");
    const organization = ours.id;
    const admin = await newMember(db, organization, "Administrador");
    const keeper = await newMember(db, organization, "EncargadoMaterial");
    const operator = await newMember(db, organization, "Operador");
    const reader = await newMember(db, organization, "Consulta");
    const stranger = await newMember(db, theirs.id, "Administrador");

    await withApp(async (call) => {
      const send = (method, route, who, body, options = {}) =>
        call(method, `/organizations/${organization}/${route}`, {
          cookie: who?.cookie,
          body,
          ...options,
        });
      const make = async (code, fields = {}, who = keeper) =>
        (
          await answers(
            await send("POST", "assets", who, {
              code,
              name: `Activo ${code}`,
              categoryId: ours.minor,
              placeId: ours.bay,
              state: "OPERATIVO",
              ...fields,
            }),
            201,
          )
        ).asset;
      const cartIn = (code, place = ours.bay) =>
        make(code, { categoryId: ours.mayor, placeId: place });
      const move = (assetId, body, who = operator, options) =>
        send("POST", `assets/${assetId}/movements`, who, body, options);
      const assignment = (personId, extra = {}) => ({
        operationId: randomUUID(),
        kind: "assignment",
        personId,
        ...extra,
      });
      const giveBack = (extra = {}) => ({
        operationId: randomUUID(),
        kind: "return",
        ...extra,
      });
      const transfer = (where, extra = {}) => ({
        operationId: randomUUID(),
        kind: "transfer",
        ...where,
        ...extra,
      });
      const recorded = async (assetId, body, who, status = 201) =>
        (await answers(await move(assetId, body, who), status)).movement;
      const history = async (assetId, who = reader) =>
        answers(await send("GET", `assets/${assetId}/movements`, who), 200);
      const holdings = async (personId, who = reader) =>
        (
          await answers(
            await send("GET", `people/${personId}/holdings`, who),
            200,
          )
        ).holdings;
      const stored = (id) => db.asset.findUniqueOrThrow({ where: { id } });
      const state = async () => ({
        assets: await db.asset.findMany({ orderBy: { id: "asc" } }),
        movements: await db.movement.findMany({ orderBy: { id: "asc" } }),
        assignments: await db.assignment.findMany({ orderBy: { id: "asc" } }),
        events: await db.auditEvent.findMany({ orderBy: { id: "asc" } }),
      });
      const nothingChanged = async (use) => {
        const before = await state();
        await use();
        assert.deepEqual(await state(), before);
      };
      const refused = (request, status, message) =>
        nothingChanged(async () => answers(await request(), status, message));
      const whereIs = async (id) => {
        const { placeId, containerId } = await stored(id);
        return { placeId, containerId };
      };

      // --- S9.9: who records a movement, and who reads.
      const hose = await make("M-1");
      await nothingChanged(async () => {
        const body = assignment(ours.ana);
        // Reading is not recording, and managing the inventory is not needed.
        for (const who of [reader, null])
          await answers(await move(hose.id, body, who), 403);
        await answers(await move(hose.id, body, stranger), 404);
        for (const origin of [null, "https://evil.example.test"])
          await answers(await move(hose.id, body, operator, { origin }), 403);
        await answers(
          await move(hose.id, body, operator, { type: "text/plain" }),
          415,
        );
        for (const who of [null]) {
          await answers(
            await send("GET", `assets/${hose.id}/movements`, who),
            403,
          );
          await answers(
            await send("GET", `people/${ours.ana}/holdings`, who),
            403,
          );
        }
        for (const route of [
          `assets/${hose.id}/movements`,
          `people/${ours.ana}/holdings`,
        ])
          await answers(await send("GET", route, stranger), 404);
      });

      // --- S1, S9.1, S9.2, S9.7: an assignment, recorded by an operator.
      const lend = assignment(ours.ana.toUpperCase(), {
        operationId: randomUUID().toUpperCase(),
        dueOn: day(7),
        note: "  Para la guardia nocturna ",
        // What is not the caller's to say is ignored.
        organizationId: theirs.id,
        actorAccountId: admin.id,
      });
      const first = await recorded(hose.id, lend, operator);
      assert.deepEqual(first, {
        id: first.id,
        operationId: lend.operationId.toLowerCase(),
        kind: "assignment",
        assetId: hose.id,
        personId: ours.ana,
        from: null,
        to: null,
        dueOn: day(7),
        note: "Para la guardia nocturna",
        recordedAt: first.recordedAt,
      });
      assert.ok(Number.isFinite(Date.parse(first.recordedAt)));
      assert.ok(Math.abs(Date.now() - Date.parse(first.recordedAt)) < 60_000);
      // The account that recorded it is kept, and not answered.
      const row = await db.movement.findUniqueOrThrow({
        where: { id: first.id },
      });
      assert.equal(row.actorAccountId, operator.id);
      assert.equal(row.organizationId, organization);
      assert.equal(row.operationId, lend.operationId.toLowerCase());
      assert.equal(row.kind, "ASIGNACION");
      assert.equal(row.note, "Para la guardia nocturna");
      assert.equal(JSON.stringify(first).includes(operator.id), false);
      const held = await db.assignment.findFirstOrThrow({
        where: { assetId: hose.id },
      });
      assert.equal(held.personId, ours.ana);
      assert.equal(held.openedById, first.id);
      assert.equal(held.closedById, null);
      assert.equal(held.dueOn.toISOString().slice(0, 10), day(7));
      // S9.5: it keeps its place while it is assigned.
      assert.deepEqual(await whereIs(hose.id), {
        placeId: ours.bay,
        containerId: null,
      });
      // S9.7: in the audit by identifiers alone, with the movement as the entity.
      assert.deepEqual(await auditOf(db, first.id), [
        {
          organizationId: organization,
          actorAccountId: operator.id,
          action: "movement.assigned",
          entityType: "Movement",
          before: null,
          after: { assetId: hose.id, personId: ours.ana, dueOn: day(7) },
        },
      ]);
      assert.equal(
        JSON.stringify(await db.auditEvent.findMany()).includes("guardia"),
        false,
        "a note is free text: no audit record keeps it",
      );
      // S11.3: who holds it, and what each one holds.
      assert.deepEqual(await history(hose.id), {
        holder: { personId: ours.ana, since: first.recordedAt, dueOn: day(7) },
        movements: [first],
      });
      assert.deepEqual(await holdings(ours.ana, operator), [
        {
          assetId: hose.id,
          code: "M-1",
          name: "Activo M-1",
          since: first.recordedAt,
          dueOn: day(7),
        },
      ]);
      assert.deepEqual(await holdings(ours.bea), []);
      for (const route of [
        `assets/${hose.id}/movements`,
        `people/${ours.ana}/holdings`,
      ])
        assert.equal(
          (await send("GET", route, reader)).headers.get("cache-control"),
          "no-store",
        );
      // Other organizations' people and assets do not exist for this one.
      await answers(
        await send("GET", `people/${theirs.ana}/holdings`, reader),
        404,
      );
      await answers(
        await send("GET", `people/${randomUUID()}/holdings`, reader),
        404,
      );
      await answers(await send("GET", "people/nope/holdings", reader), 404);
      await answers(
        await send("GET", `assets/${randomUUID()}/movements`, reader),
        404,
      );
      await answers(await send("GET", "assets/nope/movements", reader), 404);

      // --- S4, S5, S9.3, S9.4, S11.6: what an assignment is refused, and what a
      // held asset is refused. Nothing is written by any of it.
      const maintenance = await make("M-2", { state: "EN_MANTENCION" });
      const retired = await make("M-3");
      await answers(
        await send("POST", `assets/${retired.id}/decommission`, keeper, {
          decommissionedOn: day(),
          decommissionReason: REASON,
        }),
        200,
      );
      const cart = await cartIn("C-1");
      const deleted = await make("M-4");
      await answers(await send("DELETE", `assets/${deleted.id}`, keeper), 200);
      const foreignAsset = (
        await answers(
          await call("POST", `/organizations/${theirs.id}/assets`, {
            cookie: stranger.cookie,
            body: {
              code: "F-1",
              name: "Ajeno",
              categoryId: theirs.minor,
              placeId: theirs.bay,
              state: "OPERATIVO",
            },
          }),
          201,
        )
      ).asset;
      const loose = await make("M-5");
      await nothingChanged(async () => {
        const conflict = async (assetId, personId, message) =>
          answers(await move(assetId, assignment(personId)), 409, message);
        // Already held, in maintenance, retired, a cart.
        await conflict(hose.id, ours.bea, "The asset is already assigned");
        await conflict(
          maintenance.id,
          ours.bea,
          "Only an operative asset can be assigned",
        );
        await conflict(
          retired.id,
          ours.bea,
          "Only an operative asset can be assigned",
        );
        await conflict(cart.id, ours.bea, "A cart cannot be assigned");
        // An inactive person receives nothing new.
        await conflict(
          loose.id,
          ours.gone,
          "An inactive person cannot receive material",
        );
        // What does not exist for this organization.
        await answers(await move(deleted.id, assignment(ours.bea)), 404);
        await answers(await move(foreignAsset.id, assignment(ours.bea)), 404);
        await answers(await move(randomUUID(), assignment(ours.bea)), 404);
        await answers(await move("nope", assignment(ours.bea)), 404);
        await answers(await move(loose.id, assignment(theirs.ana)), 404);
        await answers(await move(loose.id, assignment(randomUUID())), 404);
        // A request that cannot be read.
        for (const body of [
          {},
          { kind: "assignment", personId: ours.bea },
          { operationId: randomUUID(), kind: "assignment" },
          assignment(ours.bea, { operationId: "nope" }),
          assignment("nope"),
          assignment(7),
          assignment(ours.bea, { kind: "lend" }),
          assignment(ours.bea, { dueOn: day(-1) }),
          assignment(ours.bea, { dueOn: "2026-02-30" }),
          assignment(ours.bea, { dueOn: "mañana" }),
          assignment(ours.bea, { note: "" }),
          assignment(ours.bea, { note: "x".repeat(501) }),
          assignment(ours.bea, { note: 3 }),
          // An assignment keeps the asset where it is.
          assignment(ours.bea, { placeId: ours.yard }),
          assignment(ours.bea, { containerId: cart.id }),
        ])
          await answers(await move(loose.id, body), 400, INVALID);
        // Written as they are: not what JSON.stringify would write.
        for (const raw of ["{", '"text"', "null", "[]"])
          await answers(
            await move(loose.id, undefined, operator, { raw }),
            400,
          );
      });
      // S9.4: while it is assigned it does not move nor is it retired nor deleted.
      await refused(
        () => move(hose.id, transfer({ placeId: ours.yard })),
        409,
        "An assigned asset cannot be transferred until it is returned",
      );
      await refused(
        () =>
          send("POST", `assets/${hose.id}/decommission`, keeper, {
            decommissionedOn: day(),
            decommissionReason: REASON,
          }),
        409,
        "An assigned asset cannot be decommissioned until it is returned",
      );
      await refused(
        () => send("DELETE", `assets/${hose.id}`, keeper),
        409,
        "An asset with movements cannot be deleted: it stays in the history",
      );
      // The other fields of an assigned asset are edited as any asset's.
      await answers(
        await send("PATCH", `assets/${hose.id}`, keeper, { name: "Manguera" }),
        200,
      );
      // S9.3: what is held does not become a cart, the group that is never
      // assigned, whatever else is sent. It changes to another group as before,
      // and what nobody holds becomes Material Mayor as before.
      for (const fields of [
        { categoryId: ours.mayor },
        { name: "Carro", categoryId: ours.mayor },
      ])
        await refused(
          () => send("PATCH", `assets/${hose.id}`, keeper, fields),
          409,
          "An assigned asset cannot change to Material Mayor until it is returned",
        );
      assert.equal((await stored(hose.id)).categoryId, ours.minor);
      for (const categoryId of [ours.other, ours.minor])
        await answers(
          await send("PATCH", `assets/${hose.id}`, keeper, { categoryId }),
          200,
        );
      const unheld = await make("M-12");
      await answers(
        await send("PATCH", `assets/${unheld.id}`, keeper, {
          categoryId: ours.mayor,
        }),
        200,
      );
      assert.equal((await stored(unheld.id)).categoryId, ours.mayor);
      // S9.6: the edit never says where it is.
      for (const where of [
        { placeId: ours.yard },
        { placeId: ours.bay },
        { placeId: null },
        { containerId: cart.id },
        { containerId: null },
        { name: "Otra", placeId: ours.yard },
      ])
        await refused(
          () => send("PATCH", `assets/${hose.id}`, keeper, where),
          400,
          INVALID,
        );

      // --- S10.4: a return closes the assignment, and says where it went.
      const free = await make("M-6");
      await refused(
        () => move(free.id, giveBack()),
        409,
        "The asset is not assigned",
      );
      // Not naming a place sends it back to the one it kept.
      const kept = await recorded(
        hose.id,
        giveBack({ note: "Sin novedad" }),
        keeper,
      );
      assert.deepEqual(kept, {
        id: kept.id,
        kind: "return",
        assetId: hose.id,
        // Whose it was: the person of the assignment it closes.
        personId: ours.ana,
        from: { placeId: ours.bay, containerId: null },
        to: { placeId: ours.bay, containerId: null },
        dueOn: null,
        note: "Sin novedad",
        operationId: kept.operationId,
        recordedAt: kept.recordedAt,
      });
      const closed = await db.assignment.findFirstOrThrow({
        where: { assetId: hose.id },
      });
      assert.equal(closed.closedById, kept.id);
      assert.equal(closed.openedById, first.id);
      assert.deepEqual(await whereIs(hose.id), {
        placeId: ours.bay,
        containerId: null,
      });
      assert.deepEqual(await auditOf(db, kept.id), [
        {
          organizationId: organization,
          actorAccountId: keeper.id,
          action: "movement.returned",
          entityType: "Movement",
          before: { placeId: ours.bay, containerId: null },
          after: {
            assetId: hose.id,
            personId: ours.ana,
            placeId: ours.bay,
            containerId: null,
          },
        },
      ]);
      assert.deepEqual((await history(hose.id)).holder, null);
      assert.deepEqual(
        (await history(hose.id)).movements.map(({ id }) => id),
        [kept.id, first.id],
        "newest first",
      );
      assert.deepEqual(await holdings(ours.ana), []);
      // It is held again by someone else, and comes back to a place asked for.
      await recorded(hose.id, assignment(ours.bea), operator);
      assert.deepEqual((await history(hose.id)).holder.personId, ours.bea);
      assert.deepEqual(await holdings(ours.ana), []);
      assert.deepEqual(
        (await holdings(ours.bea)).map(({ assetId }) => assetId),
        [hose.id],
      );
      // A place of another organization, or one that does not exist.
      await refused(
        () => move(hose.id, giveBack({ placeId: theirs.bay })),
        404,
      );
      await refused(
        () => move(hose.id, giveBack({ placeId: randomUUID() })),
        404,
      );
      await refused(
        () =>
          move(hose.id, giveBack({ placeId: ours.bay, containerId: cart.id })),
        400,
        INVALID,
      );
      // A cart that is none, or that cannot hold it, is refused with the asset still held.
      const plain = await make("M-7");
      await refused(
        () => move(hose.id, giveBack({ containerId: plain.id })),
        409,
      );
      await refused(
        () => move(hose.id, giveBack({ containerId: foreignAsset.id })),
        404,
      );
      const back = await recorded(
        hose.id,
        giveBack({ placeId: ours.yard.toUpperCase() }),
        operator,
      );
      assert.deepEqual(back.from, { placeId: ours.bay, containerId: null });
      assert.deepEqual(back.to, { placeId: ours.yard, containerId: null });
      assert.equal(back.personId, ours.bea);
      assert.deepEqual(await whereIs(hose.id), {
        placeId: ours.yard,
        containerId: null,
      });
      assert.deepEqual(await holdings(ours.bea), []);
      // Back in a cart.
      await recorded(hose.id, assignment(ours.ana), operator);
      const inCart = await recorded(
        hose.id,
        giveBack({ containerId: cart.id }),
        operator,
      );
      assert.deepEqual(inCart.to, { placeId: null, containerId: cart.id });
      assert.deepEqual(await whereIs(hose.id), {
        placeId: null,
        containerId: cart.id,
      });

      // --- S6, S10.5: a transfer moves the asset, and what is inside a cart with it.
      const out = await recorded(
        hose.id,
        transfer({ placeId: ours.bay }),
        keeper,
      );
      assert.deepEqual(out, {
        id: out.id,
        operationId: out.operationId,
        kind: "transfer",
        assetId: hose.id,
        personId: null,
        from: { placeId: null, containerId: cart.id },
        to: { placeId: ours.bay, containerId: null },
        dueOn: null,
        note: null,
        recordedAt: out.recordedAt,
      });
      assert.deepEqual(await whereIs(hose.id), {
        placeId: ours.bay,
        containerId: null,
      });
      assert.deepEqual(await auditOf(db, out.id), [
        {
          organizationId: organization,
          actorAccountId: keeper.id,
          action: "movement.transferred",
          entityType: "Movement",
          before: { placeId: null, containerId: cart.id },
          after: { assetId: hose.id, placeId: ours.bay, containerId: null },
        },
      ]);
      // To where it already is, in a place or inside a cart.
      await refused(
        () => move(hose.id, transfer({ placeId: ours.bay })),
        409,
        "The asset is already there",
      );
      await recorded(hose.id, transfer({ containerId: cart.id }), keeper);
      await refused(
        () => move(hose.id, transfer({ containerId: cart.id })),
        409,
        "The asset is already there",
      );
      // The cart moves with what is inside it, which keeps its own rows.
      const contents = await stored(hose.id);
      const carried = await recorded(
        cart.id,
        transfer({ placeId: ours.yard }),
        keeper,
      );
      assert.deepEqual(carried.from, { placeId: ours.bay, containerId: null });
      assert.deepEqual(await stored(hose.id), contents);
      assert.deepEqual(await whereIs(cart.id), {
        placeId: ours.yard,
        containerId: null,
      });
      const inside = await answers(
        await send("GET", `assets?placeId=${ours.yard}`, reader),
        200,
      );
      assert.deepEqual(inside.assets.map(({ code }) => code).sort(), [
        "C-1",
        "M-1",
      ]);
      // A cart is never inside another, nor Material Mayor inside one, and a
      // cart is a cart: what is not, or is not of the organization, is refused.
      const other = await cartIn("C-2");
      await refused(
        () => move(other.id, transfer({ containerId: cart.id })),
        409,
      );
      await refused(
        () => move(plain.id, transfer({ containerId: hose.id })),
        409,
      );
      await refused(
        () => move(plain.id, transfer({ containerId: foreignAsset.id })),
        404,
      );
      await refused(
        () => move(plain.id, transfer({ placeId: theirs.bay })),
        404,
      );
      await refused(
        () => move(plain.id, transfer({ placeId: randomUUID() })),
        404,
      );
      // It names one place or one cart.
      for (const where of [
        {},
        { placeId: null },
        { placeId: ours.yard, containerId: cart.id },
        { placeId: "nope" },
      ])
        await refused(() => move(plain.id, transfer(where)), 400, INVALID);
      // It has no person nor day to bring it back.
      await refused(
        () =>
          move(
            plain.id,
            transfer({ placeId: ours.yard }, { personId: ours.ana }),
          ),
        400,
        INVALID,
      );
      await refused(
        () =>
          move(plain.id, transfer({ placeId: ours.yard }, { dueOn: day(3) })),
        400,
        INVALID,
      );
      // Retired it is not moved; in maintenance it is.
      await refused(
        () => move(retired.id, transfer({ placeId: ours.yard })),
        409,
        "A decommissioned asset cannot be transferred",
      );
      await recorded(
        maintenance.id,
        transfer({ placeId: ours.yard }),
        operator,
      );

      // --- S8: with a movement an asset is not deleted; without, as before.
      await refused(
        () => send("DELETE", `assets/${hose.id}`, keeper),
        409,
        "An asset with movements cannot be deleted: it stays in the history",
      );
      await refused(
        () => send("DELETE", `assets/${maintenance.id}`, keeper),
        409,
        "An asset with movements cannot be deleted: it stays in the history",
      );
      const mistake = await make("M-8");
      await answers(await send("DELETE", `assets/${mistake.id}`, keeper), 200);
      // Returned, a baja is made as for any asset, and keeps the history.
      const lone = await make("M-9");
      await recorded(lone.id, assignment(ours.ana), operator);
      await recorded(lone.id, giveBack(), operator);
      await answers(
        await send("POST", `assets/${lone.id}/decommission`, keeper, {
          decommissionedOn: day(),
          decommissionReason: REASON,
        }),
        200,
      );
      assert.equal((await history(lone.id)).movements.length, 2);

      // --- I-07: a retry answers the movement already recorded, and records nothing.
      const retry = assignment(ours.bea, { dueOn: day(2), note: "Reintento" });
      const spare = await make("M-10");
      const once = await recorded(spare.id, retry, operator);
      const written = await state();
      for (const who of [operator, keeper, admin]) {
        const again = await move(spare.id, retry, who);
        assert.equal(again.status, 200);
        assert.deepEqual(await again.json(), { movement: once });
      }
      assert.deepEqual(await state(), written);
      // S10.2: and so it does when the day it was due has passed since, as it
      // does across midnight UTC: it asks for what it asked for. The movement
      // is written as it was recorded, because the log cannot be changed.
      const yesterday = day(-1);
      const late = await make("M-13");
      const lateRequest = assignment(ours.bea, {
        dueOn: yesterday,
        note: "Vencida",
      });
      const lateRow = await db.movement.create({
        data: {
          organizationId: organization,
          operationId: lateRequest.operationId,
          kind: "ASIGNACION",
          assetId: late.id,
          personId: ours.bea,
          dueOn: new Date(`${yesterday}T00:00:00.000Z`),
          note: "Vencida",
          actorAccountId: operator.id,
        },
      });
      await db.assignment.create({
        data: {
          organizationId: organization,
          assetId: late.id,
          personId: ours.bea,
          openedById: lateRow.id,
          dueOn: new Date(`${yesterday}T00:00:00.000Z`),
        },
      });
      const lateWritten = await state();
      const lateAnswer = await move(late.id, lateRequest);
      assert.equal(lateAnswer.status, 200);
      assert.deepEqual(await lateAnswer.json(), {
        movement: {
          id: lateRow.id,
          operationId: lateRow.operationId,
          kind: "assignment",
          assetId: late.id,
          personId: ours.bea,
          from: null,
          to: null,
          dueOn: yesterday,
          note: "Vencida",
          recordedAt: lateRow.createdAt.toISOString(),
        },
      });
      assert.deepEqual(await state(), lateWritten);
      // Another request under that operation is a conflict, not an invalid one.
      for (const other of [
        { ...lateRequest, note: "Otra" },
        { ...lateRequest, dueOn: day(-2) },
        { ...lateRequest, personId: ours.ana },
      ])
        await refused(() => move(late.id, other), 409, reused);
      // A new operation with a day behind us is still not recorded.
      await refused(
        () => move(late.id, { ...lateRequest, operationId: randomUUID() }),
        400,
        INVALID,
      );
      // Even when the asset is held now, which would refuse a new assignment.
      assert.equal((await move(spare.id, retry)).status, 200);
      await answers(await move(spare.id, assignment(ours.ana)), 409);
      // And after it came back and moved: the retry still gets the first answer.
      await recorded(spare.id, giveBack(), operator);
      await recorded(spare.id, transfer({ placeId: ours.yard }), operator);
      const afterwards = await state();
      assert.deepEqual(await (await move(spare.id, retry)).json(), {
        movement: once,
      });
      assert.deepEqual(await state(), afterwards);
      // The same operation for another request is refused, and changes nothing.
      for (const [assetId, body] of [
        [spare.id, { ...retry, dueOn: day(3) }],
        [spare.id, { ...retry, personId: ours.ana }],
        [spare.id, { ...retry, note: "Otro" }],
        [hose.id, retry],
        [
          spare.id,
          {
            ...transfer({ placeId: ours.bay }),
            operationId: retry.operationId,
          },
        ],
      ])
        await refused(() => move(assetId, body), 409, reused);
      // A return and a transfer retried: the same movement, nothing moved.
      const pair = await make("M-11");
      await recorded(pair.id, assignment(ours.ana), operator);
      const comeBack = giveBack({ placeId: ours.yard });
      const returned = await recorded(pair.id, comeBack, operator);
      assert.deepEqual(await (await move(pair.id, comeBack)).json(), {
        movement: returned,
      });
      const sent = transfer({ placeId: ours.bay });
      const transferred = await recorded(pair.id, sent, operator);
      const settled = await state();
      assert.deepEqual(await (await move(pair.id, sent)).json(), {
        movement: transferred,
      });
      assert.deepEqual(await state(), settled);
      // Another organization's operation is another operation.
      const shared = randomUUID();
      const strangerAsset = foreignAsset.id;
      const theirMove = await call(
        "POST",
        `/organizations/${theirs.id}/assets/${strangerAsset}/movements`,
        {
          cookie: stranger.cookie,
          body: { operationId: shared, kind: "transfer", placeId: theirs.yard },
        },
      );
      assert.equal(theirMove.status, 201);
      assert.equal(
        (
          await move(
            spare.id,
            transfer({ placeId: ours.bay }, { operationId: shared }),
          )
        ).status,
        201,
      );

      // --- I-06: a failure while recording leaves the asset as it was.
      const atomic = await make("A-1");
      const holder = await make("A-2");
      await recorded(holder.id, assignment(ours.ana), operator);
      for (const table of ["Movement", "AuditEvent"])
        await withTrigger(
          db,
          { table, body: "RAISE EXCEPTION 'probe'; RETURN NEW;" },
          async () => {
            await nothingChanged(async () => {
              for (const [assetId, body] of [
                [atomic.id, transfer({ placeId: ours.yard })],
                [atomic.id, assignment(ours.bea)],
                [holder.id, giveBack({ placeId: ours.yard })],
              ]) {
                const response = await move(assetId, body, keeper);
                assert.equal(response.status, 500, `${table} ${body.kind}`);
              }
            });
            assert.deepEqual(await whereIs(atomic.id), {
              placeId: ours.bay,
              containerId: null,
            });
            assert.equal(
              (
                await db.assignment.findFirstOrThrow({
                  where: { assetId: holder.id },
                })
              ).closedById,
              null,
            );
            assert.deepEqual(await whereIs(holder.id), {
              placeId: ours.bay,
              containerId: null,
            });
          },
        );
      // Without the failure, the same request goes through, so it was the failure.
      const body = transfer({ placeId: ours.yard });
      await recorded(atomic.id, body, keeper);
      assert.deepEqual(await whereIs(atomic.id), {
        placeId: ours.yard,
        containerId: null,
      });
    });
    console.log("PASS movements");
    process.exitCode = 0;
  } finally {
    await db.$disconnect();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
