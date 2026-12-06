if (process.env.FIREGUARD_TEST_ISOLATED !== "1") {
  throw new Error("An explicitly isolated test database is required");
}
// Fail unless the last line is reached: an event loop that empties early would
// otherwise exit as a success.
process.exitCode = 1;
// What the database itself holds about maintenance (S1, S2, S7.1, S7.2): a plan
// covers a category or one asset and repeats in months or days, an order is for
// a plan or a failure and is final once closed, and every reference stays in the
// organization. The owner meets the constraints and the trigger; the API's user,
// restricted by row-level security, adds and changes what it may, and nothing
// else.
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
const FINAL = /A closed work order cannot be changed/;

(async () => {
  const db = createDatabaseClient(process.env.DATABASE_URL);
  const appDb = createDatabaseClient(process.env.APP_DATABASE_URL);
  try {
    const [a, b] = [randomUUID(), randomUUID()];
    for (const id of [a, b])
      await db.organization.create({
        data: { id, name: `maintenance db ${id}` },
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
      const category = await made("Category", {
        organizationId,
        group: "EppEra",
        name: `C ${randomUUID()}`,
        nameKey: randomUUID(),
      });
      const place = await made("Place", {
        organizationId,
        name: `P ${randomUUID()}`,
        nameKey: randomUUID(),
      });
      const asset = () =>
        made("Asset", {
          organizationId,
          code: randomUUID(),
          codeKey: randomUUID(),
          name: "N",
          categoryId: category,
          placeId: place,
          state: "OPERATIVO",
          qrToken: randomUUID(),
        });
      return { category, asset: await asset(), spare: await asset() };
    };
    const ours = await fixtures(a);
    const theirs = await fixtures(b);

    const row = (table, defaults) => (organizationId, fields) => {
      const columns = {
        id: randomUUID(),
        organizationId,
        ...defaults,
        ...fields,
      };
      const names = Object.keys(columns).map((name) => `"${name}"`);
      return {
        id: columns.id,
        statement: `INSERT INTO "${table}" (${names}) VALUES (${Object.values(columns).map(quote)})`,
      };
    };
    const plan = row("MaintenancePlan", {
      name: "Aceite",
      intervalMonths: "6",
      firstDate: "2027-01-31",
    });
    const order = row("WorkOrder", {
      kind: "CORRECTIVA",
      reason: "Falla",
      openedByAccountId: randomUUID(),
    });
    const add = async (build, organizationId, fields) => {
      const { id, statement } = build(organizationId, fields);
      await run(statement);
      return id;
    };
    const refusesRow = (build, organizationId, fields, pattern) =>
      refuses(build(organizationId, fields).statement, pattern);
    const NONE = { categoryId: null, assetId: null };

    // S1: a plan covers a category or one asset, never both and never neither.
    const forCategory = { ...NONE, categoryId: ours.category };
    const forAsset = {
      ...NONE,
      assetId: ours.asset,
      intervalMonths: null,
      intervalDays: "90",
    };
    const categoryPlan = await add(plan, a, forCategory);
    const assetPlan = await add(plan, a, forAsset);
    const COVERS = /MaintenancePlan_covers_check/;
    await refusesRow(plan, a, NONE, COVERS);
    await refusesRow(plan, a, { ...forCategory, assetId: ours.asset }, COVERS);
    // S1, S7.1: in months or in days, never both and never neither, from one to
    // a hundred years.
    const INTERVAL = /MaintenancePlan_interval_check/;
    for (const interval of [
      { intervalMonths: null },
      { intervalDays: "30" },
      { intervalMonths: "0" },
      { intervalMonths: "-1" },
      { intervalMonths: "1201" },
    ])
      await refusesRow(plan, a, { ...forCategory, ...interval }, INTERVAL);
    for (const interval of [
      { intervalMonths: null, intervalDays: "0" },
      { intervalMonths: null, intervalDays: "36501" },
    ])
      await refusesRow(plan, a, { ...forCategory, ...interval }, INTERVAL);
    await add(plan, a, { ...forCategory, intervalMonths: "1200" });
    await add(plan, a, {
      ...forCategory,
      intervalMonths: null,
      intervalDays: "36500",
    });
    await add(plan, a, { ...forCategory, intervalMonths: "1" });
    // The name has between 1 and 100 characters, and the first date is a day of
    // the years every date of the API has.
    for (const name of ["", "x".repeat(101)])
      await refusesRow(
        plan,
        a,
        { ...forCategory, name },
        /MaintenancePlan_name_check/,
      );
    await add(plan, a, { ...forCategory, name: "ñ".repeat(100) });
    for (const firstDate of ["0999-12-31", "10000-01-01"])
      await refusesRow(
        plan,
        a,
        { ...forCategory, firstDate },
        /MaintenancePlan_firstDate_check/,
      );
    for (const firstDate of ["1000-01-01", "9999-12-31"])
      await add(plan, a, { ...forCategory, firstDate });
    // S2: a plan covers only what its organization has.
    await refusesRow(
      plan,
      a,
      { ...NONE, categoryId: theirs.category },
      /MaintenancePlan_organizationId_categoryId_fkey/,
    );
    await refusesRow(
      plan,
      a,
      { ...forAsset, assetId: theirs.asset },
      /MaintenancePlan_organizationId_assetId_fkey/,
    );
    await refusesRow(
      plan,
      a,
      { ...forAsset, assetId: randomUUID() },
      /MaintenancePlan_organizationId_assetId_fkey/,
    );

    // S2, S7.2: a preventive order belongs to a plan and has no reason; a
    // corrective one has a reason and no plan.
    const KIND = /WorkOrder_kind_check/;
    const preventive = {
      kind: "PREVENTIVA",
      planId: categoryPlan,
      reason: null,
      assetId: ours.asset,
    };
    const corrective = { assetId: ours.asset };
    await add(order, a, preventive);
    await add(order, a, corrective);
    for (const wrong of [{ planId: null }, { reason: "x" }])
      await refusesRow(order, a, { ...preventive, ...wrong }, KIND);
    for (const wrong of [{ planId: categoryPlan }, { reason: null }])
      await refusesRow(order, a, { ...corrective, ...wrong }, KIND);
    for (const reason of ["", "x".repeat(501)])
      await refusesRow(
        order,
        a,
        { ...corrective, reason },
        /WorkOrder_reason_check/,
      );
    for (const reason of ["x", "ñ".repeat(500)])
      await add(order, a, { ...corrective, reason });
    // An order is open or closed in one of two ways, and closed it says when and
    // by whom, and the day it was done if it was.
    const STATUS = /WorkOrder_status_check/;
    const done = {
      status: "REALIZADA",
      doneOn: "2026-12-01",
      closedAt: "2026-12-02T10:00:00Z",
      closedByAccountId: randomUUID(),
    };
    const cancelled = { ...done, status: "ANULADA", doneOn: null };
    await add(order, a, { ...corrective, ...done });
    await add(order, a, { ...corrective, ...cancelled });
    for (const wrong of [
      { doneOn: "2026-12-01" },
      { closedAt: "2026-12-02T10:00:00Z" },
      { closedByAccountId: randomUUID() },
      { ...done, doneOn: null },
      { ...done, closedAt: null },
      { ...done, closedByAccountId: null },
      { ...cancelled, doneOn: "2026-12-01" },
      { ...cancelled, closedAt: null },
      { ...cancelled, closedByAccountId: null },
    ])
      await refusesRow(order, a, { ...corrective, ...wrong }, STATUS);
    for (const doneOn of ["0999-12-31", "10000-01-01"])
      await refusesRow(
        order,
        a,
        { ...corrective, ...done, doneOn },
        /WorkOrder_doneOn_check/,
      );
    // S2: an order names only what its organization has.
    await refusesRow(
      order,
      a,
      { ...corrective, assetId: theirs.asset },
      /WorkOrder_organizationId_assetId_fkey/,
    );
    await refusesRow(
      order,
      a,
      { ...preventive, planId: randomUUID() },
      /WorkOrder_organizationId_planId_fkey/,
    );
    const foreignPlan = await add(plan, b, {
      ...NONE,
      categoryId: theirs.category,
    });
    await refusesRow(
      order,
      a,
      { ...preventive, planId: foreignPlan },
      /WorkOrder_organizationId_planId_fkey/,
    );
    // Not even the owner takes away what an order or a plan names.
    for (const [table, id] of [
      ["Asset", ours.asset],
      ["Category", ours.category],
      ["MaintenancePlan", categoryPlan],
    ])
      await refuses(
        `DELETE FROM "${table}" WHERE "id" = '${id}'`,
        /foreign key/,
      );

    // S7.2: an order is closed once, and then it is final, by anyone and in
    // replica mode.
    const open = await add(order, a, corrective);
    const closing = (id, fields) =>
      `UPDATE "WorkOrder" SET ${Object.entries(fields)
        .map(([column, value]) => `"${column}" = ${quote(value)}`)
        .join(", ")} WHERE "id" = '${id}'`;
    await run(closing(open, done));
    for (const change of [
      { reason: "changed" },
      { status: "ANULADA", doneOn: null },
      {
        status: "ABIERTA",
        doneOn: null,
        closedAt: null,
        closedByAccountId: null,
      },
      { doneOn: "2026-12-02" },
    ])
      await refuses(closing(open, change), FINAL);
    await assert.rejects(
      db.$transaction(async (tx) => {
        await tx.$executeRawUnsafe(
          "SET LOCAL session_replication_role = replica",
        );
        await tx.$executeRawUnsafe(closing(open, { reason: "changed" }));
      }),
      FINAL,
    );
    assert.equal(
      (await db.workOrder.findUniqueOrThrow({ where: { id: open } })).reason,
      "Falla",
    );

    // The catalog says the same as for the other inventory tables.
    const security = async (table) =>
      (
        await db.$queryRawUnsafe(
          `SELECT relrowsecurity, relforcerowsecurity FROM pg_class WHERE relname = '${table}'`,
        )
      )[0];
    const place = await security("Place");
    assert.equal(place.relrowsecurity, true);
    assert.deepEqual(await security("MaintenancePlan"), place);
    assert.deepEqual(await security("WorkOrder"), place);
    const privileges = async (table) =>
      (
        await db.$queryRawUnsafe(
          `SELECT privilege_type FROM information_schema.role_table_grants
           WHERE table_name = '${table}' AND grantee IN ('fireguard_app', 'PUBLIC') ORDER BY 1`,
        )
      ).map((entry) => entry.privilege_type);
    assert.deepEqual(await privileges("MaintenancePlan"), ["INSERT", "SELECT"]);
    assert.deepEqual(await privileges("WorkOrder"), ["INSERT", "SELECT"]);
    for (const [table, columns] of [
      [
        "MaintenancePlan",
        ["active", "firstDate", "intervalDays", "intervalMonths", "name"],
      ],
      ["WorkOrder", ["closedAt", "closedByAccountId", "doneOn", "status"]],
    ])
      assert.deepEqual(
        (
          await db.$queryRawUnsafe(
            `SELECT column_name FROM information_schema.column_privileges
             WHERE table_name = '${table}' AND grantee = 'fireguard_app' AND privilege_type = 'UPDATE'
             ORDER BY column_name`,
          )
        ).map((entry) => entry.column_name),
        columns,
        table,
      );

    // As the API's user, who reaches only the organization it declared.
    for (const table of ["MaintenancePlan", "WorkOrder"])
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
      appDb.$executeRawUnsafe(order(a, corrective).statement),
      /row-level security/,
    );
    const inA = (text) =>
      inOrganization(appDb, a, (tx) => tx.$queryRaw(sql(text)));
    for (const table of ["MaintenancePlan", "WorkOrder"]) {
      assert.equal(
        (await inA(`SELECT id FROM "${table}" WHERE "organizationId" = '${b}'`))
          .length,
        0,
        table,
      );
      assert.ok((await inA(`SELECT id FROM "${table}"`)).length > 0, table);
    }
    // It adds to its own organization and to no other.
    const theirOrder = await add(order, b, { assetId: theirs.asset });
    await assert.rejects(
      inA(order(b, { assetId: theirs.asset }).statement),
      /row-level security/,
    );
    await assert.rejects(
      inA(plan(b, { ...NONE, categoryId: theirs.category }).statement),
      /row-level security/,
    );
    await inA(order(a, corrective).statement);
    await inA(plan(a, forCategory).statement);
    // What an order or a plan is for never changes, nor does anything get
    // removed.
    for (const statement of [
      `UPDATE "WorkOrder" SET "assetId" = '${ours.spare}'`,
      `UPDATE "WorkOrder" SET "kind" = 'CORRECTIVA'`,
      `UPDATE "WorkOrder" SET "planId" = NULL`,
      `UPDATE "WorkOrder" SET "reason" = 'x'`,
      `UPDATE "WorkOrder" SET "openedAt" = now()`,
      `UPDATE "WorkOrder" SET "openedByAccountId" = NULL`,
      `UPDATE "WorkOrder" SET "organizationId" = '${b}'`,
      `UPDATE "WorkOrder" SET "id" = '${randomUUID()}'`,
      `DELETE FROM "WorkOrder"`,
      `TRUNCATE "WorkOrder"`,
      `UPDATE "MaintenancePlan" SET "categoryId" = NULL`,
      `UPDATE "MaintenancePlan" SET "assetId" = '${ours.asset}'`,
      `UPDATE "MaintenancePlan" SET "organizationId" = '${b}'`,
      `UPDATE "MaintenancePlan" SET "createdAt" = now()`,
      `DELETE FROM "MaintenancePlan"`,
      `TRUNCATE "MaintenancePlan"`,
    ])
      await assert.rejects(inA(statement), /permission denied/, statement);
    // What it may change: a plan's name, interval, first date and whether it is
    // active; an order, by closing it once.
    const mine = await add(order, a, corrective);
    assert.equal(
      (
        await inA(
          `UPDATE "MaintenancePlan" SET "name" = 'Otro', "active" = false WHERE id = '${assetPlan}' RETURNING id`,
        )
      ).length,
      1,
    );
    assert.equal((await inA(closing(mine, done) + " RETURNING id")).length, 1);
    await assert.rejects(inA(closing(mine, { doneOn: "2026-12-02" })), FINAL);
    // Another organization's rows are not even found.
    for (const statement of [
      closing(theirOrder, done) + " RETURNING id",
      `UPDATE "MaintenancePlan" SET "name" = 'x' WHERE id = '${foreignPlan}' RETURNING id`,
    ])
      assert.deepEqual(await inA(statement), [], statement);
    assert.equal(
      (await db.workOrder.findUniqueOrThrow({ where: { id: theirOrder } }))
        .status,
      "ABIERTA",
    );
    console.log("maintenance database: ok");
  } finally {
    await db.$disconnect();
    await appDb.$disconnect();
  }
  process.exitCode = 0;
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
