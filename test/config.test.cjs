const test = require("node:test");
const assert = require("node:assert/strict");
const manifest = require("../package.json");

test("quality commands are configured", () => {
  for (const name of [
    "lint",
    "format:check",
    "typecheck",
    "architecture",
    "test",
  ]) {
    assert.equal(typeof manifest.scripts[name], "string");
  }
});

test("ESLint checks TypeScript source", async () => {
  const { ESLint } = require("eslint");
  const eslint = new ESLint();
  const [result] = await eslint.lintText("const unused: string = 'x';", {
    filePath: "apps/example/src/example.ts",
  });
  assert.ok(
    result.messages.some(
      (message) => message.ruleId === "@typescript-eslint/no-unused-vars",
    ),
  );
});

test("ESLint includes application TypeScript and ignores dependencies", async () => {
  const { ESLint } = require("eslint");
  const eslint = new ESLint();
  assert.equal(
    await eslint.isPathIgnored("apps/example/src/example.ts"),
    false,
  );
  assert.equal(
    await eslint.isPathIgnored("node_modules/example/index.js"),
    true,
  );
});

test("TypeScript configuration includes application and shared sources", () => {
  const config = require("../tsconfig.json");
  assert.ok(config.include.includes("apps/**/*.ts"));
  assert.ok(config.include.includes("packages/**/*.ts"));
  assert.equal(config.compilerOptions.strict, true);
});
