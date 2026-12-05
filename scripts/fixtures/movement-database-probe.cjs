if (process.env.FIREGUARD_TEST_ISOLATED !== "1") {
  throw new Error("An explicitly isolated test database is required");
}
// Fail unless the last line is reached: an event loop that empties early would
// otherwise exit as a success.
process.exitCode = 1;
// What the database itself holds about movements (S1, S2, S3, S9): each kind
// with its own columns, a log that no statement changes, one assignment that is
// not closed per asset, and every reference inside the organization. The owner
// meets the constraints and the trigger; the API's user, restricted by
// row-level security, adds movements and closes assignments, and nothing else.
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const path = require("node:path");
const console = require("node:console");
const root = process.env.RUNTIME_DIR;
const { createDatabaseClient } = require(path.join(root, "common/database.js"));
const { inOrganization } = require(
  path.join(root, "common/organization-scope.js"),
);

const sql = (text) => Object.assign([text], { raw: [text] });
const quote = (value) => (value === null ? "NULL" : `'${value}'`);
const APPEND_ONLY = /Movement is append-only/;

(async () => {
  const db = createDatabaseClient(process.env.DATABASE_URL);
  const appDb = createDatabaseClient(process.env.APP_DATABASE_URL);
  try {
    const [a, b] = [randomUUID(), randomUUID()];
    for (const id of [a, b])
      await db.organization.create({
        data: { id, name: `movements db ${id}` },
      });
    const run = (statement) => db.$executeRawUnsafe(statement);
    const refuses = (statement, pattern) =>
      assert.rejects(run(statement), pattern, statement);
    const made = async (table, columns) => {
      const id = randomUUID();
      const names = ["id", ...Object.keys(columns)];
      const values = [id, ...Object.values(columns)];
      await run(
        `INSERT INTO "${table}" (${names.map((name) => `"${name}"`)})
         VALUES (${values.map(quote)})`,
      );
      return id;
    };
    const fixtures = async (organizationId) => {
      const category = (group) =>
        made("Category", {
          organizationId,
          group,
          name: `C ${randomUUID()}`,
          nameKey: randomUUID(),
        });
      const [minor, mayor] = [
        await category("MaterialMenor"),
        await category("MaterialMayor"),
      ];
      const place = () =>
        made("Place", {
          organizationId,
          name: `P ${randomUUID()}`,
          nameKey: randomUUID(),
        });
      const asset = (categoryId, placeId) =>
        made("Asset", {
          organizationId,
          code: randomUUID(),
          codeKey: randomUUID(),
          name: "N",
          categoryId,
          placeId,
          state: "OPERATIVO",
          qrToken: randomUUID(),
        });
      const [bay, yard] = [await place(), await place()];
      return {
        bay,
        yard,
        cart: await asset(mayor, bay),
        hose: await asset(minor, bay),
        spare: await asset(minor, bay),
        third: await asset(minor, bay),
        person: await made("Person", {
          organizationId,
          name: "Ana",
          nameKey: "ana",
          rut: "12345678-5",
        }),
      };
    };
    const ours = await fixtures(a);
    const theirs = await fixtures(b);

    const movement = (organizationId, fields) => {
      const row = {
        id: randomUUID(),
        organizationId,
        operationId: randomUUID(),
        actorAccountId: randomUUID(),
        personId: null,
        fromPlaceId: null,
        fromContainerId: null,
        toPlaceId: null,
        toContainerId: null,
        dueOn: null,
        note: null,
        ...fields,
      };
      const names = Object.keys(row).map((name) => `"${name}"`);
      return {
        id: row.id,
        statement: `INSERT INTO "Movement" (${names}) VALUES (${Object.values(row).map(quote)})`,
      };
    };
    const add = async (organizationId, fields) => {
      const { id, statement } = movement(organizationId, fields);
      await run(statement);
      return id;
    };
    const refusesMovement = (organizationId, fields, pattern) =>
      refuses(movement(organizationId, fields).statement, pattern);
    const assignment = (organizationId, fields) => {
      const row = {
        id: randomUUID(),
        organizationId,
        closedById: null,
        dueOn: null,
        ...fields,
      };
      const names = Object.keys(row).map((name) => `"${name}"`);
      return `INSERT INTO "Assignment" (${names}) VALUES (${Object.values(row).map(quote)})`;
    };

    // S1: each kind has its own columns. An assignment has a person and leaves
    // the asset where it is.
    const KIND = /Movement_kind_check/;
    const lend = {
      kind: "ASIGNACION",
      assetId: ours.hose,
      personId: ours.person,
    };
    await add(a, lend);
    await add(a, {
      ...lend,
      assetId: ours.spare,
      dueOn: "2027-01-31",
      note: "x",
    });
    for (const extra of [
      { personId: null },
      { fromPlaceId: ours.bay },
      { fromContainerId: ours.cart },
      { toPlaceId: ours.bay },
      { toContainerId: ours.cart },
    ])
      await refusesMovement(a, { ...lend, ...extra }, KIND);
    // A return and a transfer go from a place or a cart to a place or a cart,
    // with no person and no day to bring anything back.
    const give = {
      kind: "DEVOLUCION",
      assetId: ours.hose,
      fromPlaceId: ours.bay,
      toPlaceId: ours.yard,
    };
    await add(a, give);
    await add(a, { ...give, fromPlaceId: null, fromContainerId: ours.cart });
    await add(a, { ...give, toPlaceId: null, toContainerId: ours.cart });
    // It may come back to where it was; a transfer must change where it is.
    await add(a, { ...give, toPlaceId: ours.bay });
    const move = { ...give, kind: "TRASLADO" };
    await add(a, move);
    await add(a, { ...move, toPlaceId: null, toContainerId: ours.cart });
    await add(a, {
      ...move,
      fromPlaceId: null,
      fromContainerId: ours.cart,
      toPlaceId: ours.yard,
    });
    for (const kind of ["DEVOLUCION", "TRASLADO"])
      for (const extra of [
        { personId: ours.person },
        { dueOn: "2027-01-31" },
        { fromPlaceId: null },
        { fromPlaceId: ours.bay, fromContainerId: ours.cart },
        { toPlaceId: null },
        { toPlaceId: ours.yard, toContainerId: ours.cart },
      ])
        await refusesMovement(a, { ...give, kind, ...extra }, KIND);
    await refusesMovement(
      a,
      { ...move, toPlaceId: ours.bay },
      /Movement_transfer_moves_check/,
    );
    await refusesMovement(
      a,
      {
        ...move,
        fromPlaceId: null,
        fromContainerId: ours.cart,
        toPlaceId: null,
        toContainerId: ours.cart,
      },
      /Movement_transfer_moves_check/,
    );
    // The note has between 1 and 500 characters, or none.
    for (const note of ["", "x".repeat(501)])
      await refusesMovement(a, { ...give, note }, /Movement_note_check/);
    for (const note of ["x", "ñ".repeat(500)]) await add(a, { ...give, note });

    // S3: an operation is used once per organization, and another organization's
    // is another.
    const operationId = randomUUID();
    await add(a, { ...give, operationId });
    await refusesMovement(
      a,
      { ...move, operationId },
      /Movement_organizationId_operationId_key/,
    );
    await add(b, {
      kind: "DEVOLUCION",
      assetId: theirs.hose,
      fromPlaceId: theirs.bay,
      toPlaceId: theirs.yard,
      operationId,
    });

    // S2: every reference stays inside the organization.
    for (const [column, value, constraint] of [
      ["assetId", theirs.hose, "assetId"],
      ["assetId", randomUUID(), "assetId"],
      ["fromPlaceId", theirs.bay, "fromPlaceId"],
      ["toPlaceId", theirs.bay, "toPlaceId"],
      ["fromContainerId", theirs.cart, "fromContainerId"],
      ["toContainerId", theirs.cart, "toContainerId"],
    ]) {
      const base = column.startsWith("from")
        ? { ...give, toPlaceId: ours.yard }
        : give;
      const clear = column.endsWith("PlaceId")
        ? { [column.replace("Place", "Container")]: null }
        : { [column.replace("Container", "Place")]: null };
      await refusesMovement(
        a,
        { ...base, ...clear, [column]: value },
        new RegExp(`Movement_organizationId_${constraint}_fkey`),
      );
    }
    await refusesMovement(
      a,
      { ...lend, personId: theirs.person },
      /Movement_organizationId_personId_fkey/,
    );
    await refusesMovement(
      a,
      { ...lend, personId: randomUUID() },
      /Movement_organizationId_personId_fkey/,
    );
    // Not even the owner can take away what a movement names.
    for (const [table, id] of [
      ["Asset", ours.hose],
      ["Asset", ours.cart],
      ["Place", ours.bay],
      ["Place", ours.yard],
      ["Person", ours.person],
    ])
      await refuses(
        `DELETE FROM "${table}" WHERE "id" = '${id}'`,
        /foreign key/,
      );

    // S1: the log is append-only, whatever the statement, and in replica mode.
    const logged = JSON.stringify(
      await db.movement.findMany({ orderBy: { id: "asc" } }),
    );
    for (const statement of [
      `UPDATE "Movement" SET "note" = 'changed'`,
      `UPDATE "Movement" SET "id" = '${randomUUID()}'`,
      `DELETE FROM "Movement"`,
      `DELETE FROM "Movement" WHERE "organizationId" = '${b}'`,
      `TRUNCATE "Movement", "Assignment"`,
      `TRUNCATE "Organization" CASCADE`,
    ])
      await assert.rejects(run(statement), APPEND_ONLY, statement);
    // Alone, the table refuses because the assignments name it.
    await refuses(`TRUNCATE "Movement"`, /cannot truncate/);
    await assert.rejects(
      db.$transaction(async (tx) => {
        await tx.$executeRawUnsafe(
          "SET LOCAL session_replication_role = replica",
        );
        await tx.$executeRawUnsafe(`DELETE FROM "Movement"`);
      }),
      APPEND_ONLY,
    );
    await assert.rejects(
      db.movement.updateMany({ data: { note: "changed" } }),
      APPEND_ONLY,
    );
    assert.equal(
      JSON.stringify(await db.movement.findMany({ orderBy: { id: "asc" } })),
      logged,
    );

    // S2: one assignment that is not closed per asset, and one closing per
    // movement; an assignment is closed by another movement than its own.
    const opened = {
      hose: await add(a, { ...lend, assetId: ours.third }),
      other: await add(a, { ...lend, assetId: ours.third }),
    };
    const closing = await add(a, {
      ...give,
      assetId: ours.third,
    });
    const loan = (extra) => ({
      assetId: ours.third,
      personId: ours.person,
      openedById: opened.hose,
      ...extra,
    });
    await run(assignment(a, loan({})));
    // Held already: nobody else is given it, whoever writes the row.
    await refuses(
      assignment(a, loan({ openedById: opened.other })),
      /Assignment_assetId_open_key/,
    );
    // The same movement opens one assignment only.
    await refuses(
      assignment(a, loan({ assetId: ours.spare })),
      /Assignment_organizationId_openedById_key/,
    );
    await refuses(
      `UPDATE "Assignment" SET "closedById" = "openedById" WHERE "openedById" = '${opened.hose}'`,
      /Assignment_closed_by_another_check/,
    );
    await run(
      `UPDATE "Assignment" SET "closedById" = '${closing}' WHERE "openedById" = '${opened.hose}'`,
    );
    // Closed once: it is not reopened, nor closed again with another movement,
    // by anyone, and the trigger stays on in replica mode. Saying it is closed
    // by the movement that closed it changes nothing, so it is not refused.
    const REOPENED = /A closed assignment cannot be changed/;
    const another = await add(a, { ...give, assetId: ours.third });
    for (const closedById of [null, another])
      await refuses(
        `UPDATE "Assignment" SET "closedById" = ${quote(closedById)} WHERE "openedById" = '${opened.hose}'`,
        REOPENED,
      );
    await assert.rejects(
      db.$transaction(async (tx) => {
        await tx.$executeRawUnsafe(
          "SET LOCAL session_replication_role = replica",
        );
        await tx.$executeRawUnsafe(
          `UPDATE "Assignment" SET "closedById" = NULL WHERE "openedById" = '${opened.hose}'`,
        );
      }),
      REOPENED,
    );
    await run(
      `UPDATE "Assignment" SET "closedById" = '${closing}' WHERE "openedById" = '${opened.hose}'`,
    );
    assert.equal(
      (
        await db.assignment.findFirstOrThrow({
          where: { openedById: opened.hose },
        })
      ).closedById,
      closing,
    );
    // Closed, it is given again; the closed row stays as history.
    await run(assignment(a, loan({ openedById: opened.other })));
    await refuses(
      assignment(a, loan({ openedById: opened.other })),
      /Assignment_(organizationId_openedById_key|assetId_open_key)/,
    );
    // A movement closes one assignment at most.
    await refuses(
      `UPDATE "Assignment" SET "closedById" = '${closing}' WHERE "openedById" = '${opened.other}'`,
      /Assignment_organizationId_closedById_key/,
    );
    // Another organization's person, asset or movement is never named.
    const foreign = await add(b, {
      kind: "ASIGNACION",
      assetId: theirs.hose,
      personId: theirs.person,
    });
    const fresh = await add(a, { ...lend, assetId: ours.spare });
    await refuses(
      assignment(a, loan({ assetId: theirs.spare, openedById: fresh })),
      /Assignment_organizationId_assetId_fkey/,
    );
    await refuses(
      assignment(a, {
        assetId: ours.spare,
        personId: theirs.person,
        openedById: foreign,
      }),
      /Assignment_organizationId_personId_fkey|Assignment_organizationId_openedById_fkey/,
    );
    await refuses(
      assignment(a, {
        assetId: ours.spare,
        personId: ours.person,
        openedById: foreign,
      }),
      /Assignment_organizationId_openedById_fkey/,
    );
    await refuses(
      `UPDATE "Assignment" SET "closedById" = '${foreign}' WHERE "openedById" = '${opened.other}'`,
      /Assignment_organizationId_closedById_fkey/,
    );

    // S9: the catalog says the same as for the other inventory tables.
    const security = async (table) =>
      (
        await db.$queryRawUnsafe(
          `SELECT relrowsecurity, relforcerowsecurity FROM pg_class WHERE relname = '${table}'`,
        )
      )[0];
    const place = await security("Place");
    assert.equal(place.relrowsecurity, true);
    assert.deepEqual(await security("Movement"), place);
    assert.deepEqual(await security("Assignment"), place);
    const privileges = async (table) =>
      (
        await db.$queryRawUnsafe(
          `SELECT privilege_type FROM information_schema.role_table_grants
           WHERE table_name = '${table}' AND grantee IN ('fireguard_app', 'PUBLIC') ORDER BY 1`,
        )
      ).map((row) => row.privilege_type);
    assert.deepEqual(await privileges("Movement"), ["INSERT", "SELECT"]);
    assert.deepEqual(await privileges("Assignment"), ["INSERT", "SELECT"]);
    for (const [table, columns] of [
      ["Movement", []],
      ["Assignment", ["closedById"]],
    ])
      assert.deepEqual(
        (
          await db.$queryRawUnsafe(
            `SELECT column_name FROM information_schema.column_privileges
             WHERE table_name = '${table}' AND grantee = 'fireguard_app' AND privilege_type = 'UPDATE'
             ORDER BY column_name`,
          )
        ).map((row) => row.column_name),
        columns,
        table,
      );

    // S9: as the API's user, who reaches only the organization it declared.
    const owned = async () =>
      JSON.stringify([
        await db.movement.findMany({ orderBy: { id: "asc" } }),
        await db.assignment.findMany({ orderBy: { id: "asc" } }),
      ]);
    for (const table of ["Movement", "Assignment"])
      assert.equal(
        (
          await appDb.$queryRawUnsafe(
            `SELECT count(*)::int AS n FROM "${table}"`,
          )
        )[0].n,
        0,
        table,
      );
    await assert.rejects(
      appDb.$executeRawUnsafe(movement(a, give).statement),
      /row-level security/,
    );
    const inA = (text) =>
      inOrganization(appDb, a, (tx) => tx.$queryRaw(sql(text)));
    const before = await owned();
    for (const table of ["Movement", "Assignment"])
      assert.equal(
        (await inA(`SELECT id FROM "${table}" WHERE "organizationId" = '${b}'`))
          .length,
        0,
        table,
      );
    assert.ok((await inA(`SELECT id FROM "Movement"`)).length > 0);
    // It adds to its own organization's log, and not to another's.
    await assert.rejects(
      inA(
        movement(b, {
          ...give,
          assetId: theirs.hose,
          fromPlaceId: theirs.bay,
          toPlaceId: theirs.yard,
        }).statement,
      ),
      /row-level security/,
    );
    await inA(movement(a, { ...give, note: "by the API" }).statement);
    await assert.rejects(
      inA(
        assignment(b, {
          assetId: theirs.spare,
          personId: theirs.person,
          openedById: foreign,
        }),
      ),
      /row-level security/,
    );
    // It changes nothing it wrote, and removes nothing.
    for (const statement of [
      `UPDATE "Movement" SET "note" = 'x'`,
      `DELETE FROM "Movement"`,
      `TRUNCATE "Movement"`,
      `UPDATE "Assignment" SET "personId" = '${ours.person}'`,
      `UPDATE "Assignment" SET "openedById" = '${closing}'`,
      `UPDATE "Assignment" SET "assetId" = '${ours.spare}'`,
      `UPDATE "Assignment" SET "organizationId" = '${b}'`,
      `UPDATE "Assignment" SET "dueOn" = now()`,
      `DELETE FROM "Assignment"`,
      `TRUNCATE "Assignment"`,
    ])
      await assert.rejects(inA(statement), /permission denied/, statement);
    // The one thing it does to an assignment: close it, once, with a movement
    // of its organization, and not another's.
    const held = (
      await db.assignment.findFirstOrThrow({
        where: { organizationId: a, closedById: null },
      })
    ).id;
    const mine = await add(a, {
      kind: "DEVOLUCION",
      assetId: ours.third,
      fromPlaceId: ours.bay,
      toPlaceId: ours.yard,
    });
    await assert.rejects(
      inA(
        `UPDATE "Assignment" SET "closedById" = '${foreign}' WHERE id = '${held}'`,
      ),
      /foreign key/,
    );
    const closed = await inA(
      `UPDATE "Assignment" SET "closedById" = '${mine}' WHERE id = '${held}' RETURNING id`,
    );
    assert.equal(closed.length, 1);
    assert.equal(
      (
        await inA(
          `UPDATE "Assignment" SET "closedById" = '${mine}' WHERE id = '${randomUUID()}' RETURNING id`,
        )
      ).length,
      0,
    );
    // Closed, the API's user cannot reopen it, nor close it with another one.
    for (const closedById of [null, another])
      await assert.rejects(
        inA(
          `UPDATE "Assignment" SET "closedById" = ${quote(closedById)} WHERE id = '${held}'`,
        ),
        REOPENED,
      );
    assert.equal(
      (await db.assignment.findUniqueOrThrow({ where: { id: held } }))
        .closedById,
      mine,
    );
    const stranger = await db.assignment.findMany({
      where: { organizationId: b },
    });
    assert.deepEqual(stranger, []);
    assert.notEqual(await owned(), before, "the API's own changes were made");
    console.log("movements database: ok");
  } finally {
    await db.$disconnect();
    await appDb.$disconnect();
  }
  process.exitCode = 0;
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
