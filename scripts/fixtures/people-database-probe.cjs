if (process.env.FIREGUARD_TEST_ISOLATED !== "1") {
  throw new Error("An explicitly isolated test database is required");
}
// Fail unless the last line is reached: an event loop that empties early would
// otherwise exit as a success.
process.exitCode = 1;
// The table of people in the database itself (S1, S3, S9): the owner meets its
// constraints, and the API's user, restricted by row-level security, reaches
// only its organization and changes only some columns.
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

(async () => {
  const db = createDatabaseClient(process.env.DATABASE_URL);
  const appDb = createDatabaseClient(process.env.APP_DATABASE_URL);
  try {
    const [a, b] = [randomUUID(), randomUUID()];
    for (const id of [a, b])
      await db.organization.create({ data: { id, name: `people db ${id}` } });
    const [memberA, memberB] = await Promise.all(
      [a, b].map(
        async (organizationId) =>
          (await db.user.create({ data: { organizationId, role: "Consulta" } }))
            .id,
      ),
    );
    const insert = (organizationId, rut, userId = null) =>
      `INSERT INTO "Person" ("id", "organizationId", "name", "nameKey", "rut", "userId")
       VALUES ('${randomUUID()}', '${organizationId}', 'N', 'n', ${quote(rut)}, ${quote(userId)})`;
    const refuses = (statement, pattern) =>
      assert.rejects(db.$executeRawUnsafe(statement), pattern, statement);

    // S1: the RUT is kept as the application writes it.
    for (const rut of [
      "abc",
      "12345678-k",
      "123456789-5",
      "01-9",
      "0-0",
      "-5",
      "1-",
      "1-55",
      "12.345.678-5",
      " 12345678-5",
      "12345678-5\n",
      "12345678",
    ])
      await refuses(insert(a, rut), /Person_rut_check/);
    for (const rut of ["1-9", "12345678-5", "99999999-K"])
      await db.$executeRawUnsafe(insert(a, rut));
    // S1: unique per organization, free in another.
    await refuses(insert(a, "1-9"), /Person_organizationId_rut_key/);
    await db.$executeRawUnsafe(insert(b, "1-9"));
    // S3: the member must be of the same organization, and is one person at most.
    await refuses(
      insert(a, "2-7", memberB),
      /Person_organizationId_userId_fkey/,
    );
    await refuses(
      insert(a, "2-7", randomUUID()),
      /Person_organizationId_userId_fkey/,
    );
    await db.$executeRawUnsafe(insert(a, "2-7", memberA));
    await refuses(
      insert(a, "3-5", memberA),
      /Person_organizationId_userId_key/,
    );
    await db.$executeRawUnsafe(insert(a, "4-3"));
    await db.$executeRawUnsafe(insert(a, "6-K"));
    await refuses(
      `DELETE FROM "User" WHERE "id" = '${memberA}'`,
      /Person_organizationId_userId_fkey/,
    );

    // S9: the catalog says the same as for the other inventory tables.
    const [place, person] = ["Place", "Person"].map(
      async (table) =>
        (
          await db.$queryRawUnsafe(
            `SELECT relrowsecurity, relforcerowsecurity FROM pg_class WHERE relname = '${table}'`,
          )
        )[0],
    );
    assert.deepEqual(await person, await place);
    assert.equal((await person).relrowsecurity, true);
    const updatable = await db.$queryRawUnsafe(
      `SELECT column_name FROM information_schema.column_privileges
       WHERE table_name = 'Person' AND grantee = 'fireguard_app' AND privilege_type = 'UPDATE'
       ORDER BY column_name`,
    );
    assert.deepEqual(
      updatable.map((row) => row.column_name),
      ["active", "erasedAt", "name", "nameKey", "rut", "userId"],
    );
    const tablePrivileges = await db.$queryRawUnsafe(
      `SELECT privilege_type FROM information_schema.role_table_grants
       WHERE table_name = 'Person' AND grantee IN ('fireguard_app', 'PUBLIC') ORDER BY 1`,
    );
    assert.deepEqual(
      tablePrivileges.map((row) => row.privilege_type),
      ["INSERT", "SELECT"],
    );

    // S9: as the API's user.
    const mine = await db.person.findFirstOrThrow({
      where: { organizationId: a, rut: "1-9" },
    });
    const theirs = await db.person.findFirstOrThrow({
      where: { organizationId: b, rut: "1-9" },
    });
    const owned = async () =>
      JSON.stringify(await db.person.findMany({ orderBy: { id: "asc" } }));
    assert.equal(
      (
        await appDb.$queryRawUnsafe(`SELECT count(*)::int AS n FROM "Person"`)
      )[0].n,
      0,
    );
    await assert.rejects(
      appDb.$executeRawUnsafe(insert(a, "9-4")),
      /row-level security/,
    );
    const inA = (text) =>
      inOrganization(appDb, a, (tx) => tx.$queryRaw(sql(text)));
    const before = await owned();
    assert.equal(
      (await inA(`SELECT id FROM "Person" WHERE "organizationId" = '${b}'`))
        .length,
      0,
    );
    assert.equal(
      (
        await inA(
          `UPDATE "Person" SET "name" = 'x' WHERE id = '${theirs.id}' RETURNING id`,
        )
      ).length,
      0,
    );
    await assert.rejects(inA(insert(b, "9-4")), /row-level security/);
    for (const statement of [
      `DELETE FROM "Person" WHERE id = '${mine.id}'`,
      `UPDATE "Person" SET "organizationId" = '${b}' WHERE id = '${mine.id}'`,
      `UPDATE "Person" SET "id" = '${randomUUID()}' WHERE id = '${mine.id}'`,
      `UPDATE "Person" SET "createdAt" = now() WHERE id = '${mine.id}'`,
      `TRUNCATE "Person"`,
    ])
      await assert.rejects(inA(statement), /permission denied/, statement);
    await assert.rejects(
      inA(
        `UPDATE "Person" SET "userId" = '${memberB}' WHERE id = '${mine.id}'`,
      ),
      /foreign key/,
    );
    assert.equal(await owned(), before);
    const changed = await inA(
      `UPDATE "Person" SET "name" = 'Own', "nameKey" = 'own', "active" = false WHERE id = '${mine.id}' RETURNING id`,
    );
    assert.equal(changed.length, 1);
    console.log("people database: ok");
  } finally {
    await db.$disconnect();
    await appDb.$disconnect();
  }
  process.exitCode = 0;
})();
