const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { ESLint } = require("eslint");

test("lint refuses a reading of the clock inside a domain layer", async () => {
  const eslint = new ESLint({ cwd: path.resolve(__dirname, "..") });
  const rules = async (code, layer, module = "identidad") => {
    const [result] = await eslint.lintText(code, {
      filePath: `apps/api/src/modules/${module}/${layer}/sample.ts`,
    });
    return result.messages.map((message) => message.ruleId);
  };
  for (const reading of [
    "export const value = new Date();",
    "export const value = Date.now();",
    "export const value = Date();",
    "export const value = Date.now;",
  ])
    assert.deepEqual(
      await rules(reading, "dominio"),
      ["no-restricted-syntax"],
      reading,
    );
  assert.deepEqual(
    await rules(
      "export const value = new Date();",
      "dominio",
      "organizaciones",
    ),
    ["no-restricted-syntax"],
  );
  // A date computed from a given instant is not a reading.
  const computed = "export const value = (now: number) => new Date(now + 1);";
  assert.deepEqual(await rules(computed, "dominio"), []);
  // Outer layers may read it.
  assert.deepEqual(
    await rules("export const value = new Date();", "aplicacion"),
    [],
  );
});
