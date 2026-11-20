const test = require("node:test");
const assert = require("node:assert/strict");
const { scripts } = require("../package.json");

test("typecheck generates the Prisma client before checking types", () => {
  assert.match(scripts.typecheck, /prisma generate\s*&&\s*tsc --noEmit/);
});
