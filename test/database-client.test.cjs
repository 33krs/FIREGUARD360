const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const {
  buildApiInCopy,
} = require("../scripts/fixtures/isolated-api-build.cjs");

test("database client requires explicit configuration and disconnects without connecting", async (t) => {
  const output = buildApiInCopy(t, "fireguard-db-client-");
  const { createDatabaseClient } = require(
    path.join(output, "common/database.js"),
  );
  assert.throws(() => createDatabaseClient(""), /DATABASE_URL/);
  const client = createDatabaseClient("postgresql://localhost:5432/example");
  await client.$disconnect();
});
