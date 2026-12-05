const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const {
  buildApiInCopy,
} = require("../scripts/fixtures/isolated-api-build.cjs");

const generated = path.resolve(__dirname, "../apps/api/src/generated");
/** When each file of the real client was last written. */
const written = () =>
  fs.existsSync(generated)
    ? fs
        .readdirSync(generated, { recursive: true })
        .sort()
        .map(
          (name) =>
            `${name} ${fs.statSync(path.join(generated, name)).mtimeMs}`,
        )
    : [];

test("API build generates and compiles the Prisma client without database credentials", (t) => {
  const before = written();
  const output = buildApiInCopy(t, "fireguard-client-build-");
  const { PrismaClient } = require(
    path.join(output, "generated/prisma/client.js"),
  );
  assert.equal(typeof PrismaClient, "function");
  // Other tests compile from the real client while this one runs.
  assert.deepEqual(written(), before);
});
