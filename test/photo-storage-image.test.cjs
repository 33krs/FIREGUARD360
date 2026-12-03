const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");

test("the S3 test image is the same in the compose file, the integration test and the CI step", () => {
  const image = (file) => {
    const found = fs
      .readFileSync(path.join(root, file), "utf8")
      .match(/pgsty\/silo:RELEASE\.[0-9T-]+Z/g);
    assert.ok(found && found.length >= 1, file);
    return new Set(found);
  };
  // The integration test never pulls: CI must hold exactly the image it starts.
  const [compose, integration, ci] = [
    "docker-compose.yml",
    "test/prisma-integration.test.cjs",
    ".github/workflows/ci.yml",
  ].map(image);
  assert.equal(compose.size, 1);
  assert.deepEqual(integration, compose);
  assert.deepEqual(ci, compose);
});
