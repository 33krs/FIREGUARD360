if (process.env.FIREGUARD_TEST_ISOLATED !== "1") {
  throw new Error("An explicitly isolated test database is required");
}
// Fail unless the last line is reached: an event loop that empties early would
// otherwise exit as a success.
process.exitCode = 1;
// What the database itself holds about inspections (S3, S4, S7.4, S7.5): a
// checklist is a list of 1 to 50 items per category, an inspection is signed,
// names the order a failed critical item opened and is final once it is made,
// and every reference stays in the organization. The owner meets the
// constraints and the trigger; the API's user, restricted by row-level
// security, adds and changes what it may, and nothing else.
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
const APPEND_ONLY = /Inspection is append-only/;

(async () => {
  const db = createDatabaseClient(process.env.DATABASE_URL);
  const appDb = createDatabaseClient(process.env.APP_DATABASE_URL);
  try {
    const [a, b] = [randomUUID(), randomUUID()];
    for (const id of [a, b])
      await db.organization.create({
        data: { id, name: `inspection db ${id}` },
      });
    const run = (statement) => db.$executeRawUnsafe(statement);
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
      const category = () =>
        made("Category", {
          organizationId,
          group: "EppEra",
          name: `C ${randomUUID()}`,
          nameKey: randomUUID(),
        });
      const first = await category();
      const place = await made("Place", {
        organizationId,
        name: `P ${randomUUID()}`,
        nameKey: randomUUID(),
      });
      const asset = await made("Asset", {
        organizationId,
        code: randomUUID(),
        codeKey: randomUUID(),
        name: "N",
        categoryId: first,
        placeId: place,
        state: "OPERATIVO",
        qrToken: randomUUID(),
      });
      const failure = await made("WorkOrder", {
        organizationId,
        assetId: asset,
        kind: "CORRECTIVA",
        reason: "Falla",
        openedByAccountId: randomUUID(),
      });
      return { category: first, spare: await category(), asset, failure };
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
    const item = (text, critical = false) => ({ text, critical });
    const json = (value) => JSON.stringify(value).replaceAll("'", "''");
    const checklist = row("Checklist", {
      items: json([
        item("Presión del cilindro", true),
        item("Estado del arnés"),
      ]),
    });
    const inspectionRow = row("Inspection", {
      inspectorAccountId: randomUUID(),
      inspectorRole: "Operador",
      outcome: "APROBADA",
      results: json([
        {
          text: "Estado del arnés",
          critical: false,
          outcome: "CUMPLE",
          note: null,
        },
      ]),
    });
    // Each inspection has an operation of its own unless it says otherwise.
    const inspection = (organizationId, fields) =>
      inspectionRow(organizationId, { operationId: randomUUID(), ...fields });
    const refuses = (build, organizationId, fields, pattern) =>
      assert.rejects(run(build(organizationId, fields).statement), pattern);
    const add = async (build, organizationId, fields) => {
      const { id, statement } = build(organizationId, fields);
      await run(statement);
      return id;
    };

    // S3: one checklist per category, a list of 1 to 50 items, in the
    // organization of the category.
    const list = (size) =>
      json(Array.from({ length: size }, (_, index) => item(`Ítem ${index}`)));
    const ITEMS = /Checklist_items_check/;
    const mine = await add(checklist, a, { categoryId: ours.category });
    await refuses(
      checklist,
      a,
      { categoryId: ours.category },
      /Checklist_organizationId_categoryId_key/,
    );
    for (const items of ["[]", "{}", "null", '"x"', list(51)])
      await refuses(checklist, a, { categoryId: ours.spare, items }, ITEMS);
    await add(checklist, a, { categoryId: ours.spare, items: list(50) });
    await refuses(checklist, a, { categoryId: theirs.category }, /foreign key/);
    await refuses(
      checklist,
      a,
      { categoryId: ours.category, version: "0" },
      /Checklist_version_check|Checklist_organizationId_categoryId_key/,
    );
    await add(checklist, b, { categoryId: theirs.category });

    // S4, S7.4: an inspection that failed a critical item opened an order, and
    // only that one; the order and the asset are the organization's own.
    const FAILED = {
      outcome: "REPROBADA",
      correctiveOrderId: ours.failure,
    };
    const inspected = { assetId: ours.asset };
    const ORDER = /Inspection_order_check/;
    await add(inspection, a, inspected);
    await add(inspection, a, { ...inspected, ...FAILED });
    await refuses(inspection, a, { ...inspected, outcome: "REPROBADA" }, ORDER);
    await refuses(
      inspection,
      a,
      { ...inspected, correctiveOrderId: ours.failure },
      ORDER,
    );
    await refuses(
      inspection,
      a,
      { ...inspected, ...FAILED, correctiveOrderId: theirs.failure },
      /foreign key/,
    );
    await refuses(inspection, a, { assetId: theirs.asset }, /foreign key/);
    for (const results of ["[]", "{}", list(51)])
      await refuses(
        inspection,
        a,
        { ...inspected, results },
        /Inspection_results_check/,
      );
    await refuses(
      inspection,
      a,
      { ...inspected, inspectorRole: "Otro" },
      /invalid input value for enum/,
    );
    // The identifier of the operation is the client's: used once.
    const operationId = randomUUID();
    await add(inspection, a, { ...inspected, operationId });
    await refuses(
      inspection,
      a,
      { ...inspected, operationId },
      /Inspection_organizationId_operationId_key/,
    );
    await add(inspection, b, { assetId: theirs.asset, operationId });

    // S7.5: nothing changes or goes away after it is made, not even to the owner.
    for (const statement of [
      `UPDATE "Inspection" SET "outcome" = 'APROBADA'`,
      `UPDATE "Inspection" SET "results" = '[]'`,
      `DELETE FROM "Inspection"`,
      `TRUNCATE "Inspection"`,
    ])
      await assert.rejects(run(statement), APPEND_ONLY, statement);

    // The API's user: the privileges of each table.
    assert.deepEqual(
      (
        await db.$queryRawUnsafe(
          `SELECT column_name FROM information_schema.column_privileges
           WHERE table_name = 'Checklist' AND grantee = 'fireguard_app' AND privilege_type = 'UPDATE'
           ORDER BY column_name`,
        )
      ).map((entry) => entry.column_name),
      ["items", "updatedAt", "version"],
    );
    assert.deepEqual(
      (
        await db.$queryRawUnsafe(
          `SELECT privilege_type FROM information_schema.table_privileges
           WHERE table_name = 'Inspection' AND grantee = 'fireguard_app'
           ORDER BY privilege_type`,
        )
      ).map((entry) => entry.privilege_type),
      ["INSERT", "SELECT"],
    );

    // As the API's user, who reaches only the organization it declared.
    for (const table of ["Checklist", "Inspection"])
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
      appDb.$executeRawUnsafe(inspection(a, inspected).statement),
      /row-level security/,
    );
    const inA = (text) =>
      inOrganization(appDb, a, (tx) => tx.$queryRaw(sql(text)));
    for (const table of ["Checklist", "Inspection"]) {
      assert.equal(
        (await inA(`SELECT id FROM "${table}" WHERE "organizationId" = '${b}'`))
          .length,
        0,
        table,
      );
      assert.ok((await inA(`SELECT id FROM "${table}"`)).length > 0, table);
    }
    // It adds to its own organization and to no other.
    for (const statement of [
      inspection(b, { assetId: theirs.asset }).statement,
      checklist(b, { categoryId: theirs.spare }).statement,
    ])
      await assert.rejects(inA(statement), /row-level security/, statement);
    await inA(inspection(a, inspected).statement);
    // A checklist is replaced as a whole and nothing else of it changes.
    for (const statement of [
      `UPDATE "Checklist" SET "categoryId" = '${ours.spare}'`,
      `UPDATE "Checklist" SET "organizationId" = '${b}'`,
      `UPDATE "Checklist" SET "id" = '${randomUUID()}'`,
      `DELETE FROM "Checklist"`,
      `TRUNCATE "Checklist"`,
      `UPDATE "Inspection" SET "outcome" = 'APROBADA'`,
      `DELETE FROM "Inspection"`,
      `TRUNCATE "Inspection"`,
    ])
      await assert.rejects(inA(statement), /permission denied/, statement);
    assert.equal(
      (
        await inA(
          `UPDATE "Checklist" SET "items" = '${json([item("Otro")])}', "version" = 2 WHERE id = '${mine}' RETURNING id`,
        )
      ).length,
      1,
    );
    // Another organization's rows are not even found.
    assert.deepEqual(
      await inA(
        `UPDATE "Checklist" SET "version" = 9 WHERE "organizationId" = '${b}' RETURNING id`,
      ),
      [],
    );
    console.log("inspection database: ok");
  } finally {
    await db.$disconnect();
    await appDb.$disconnect();
  }
  process.exitCode = 0;
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
