const test = require("node:test");
const assert = require("node:assert/strict");
const { load, plain } = require("../scripts/fixtures/inventory-load.cjs");

const rules = () =>
  load("modules/inventario/dominio/asset-decommission.ts", {
    "./asset": load("modules/inventario/dominio/asset.ts", {
      "../../../common/display-name": load("common/display-name.ts"),
    }),
    "../../../common/display-name": load("common/display-name.ts"),
  });

test("a baja is read from a date and a reason, both required", () => {
  const { readDecommission } = rules();
  assert.deepEqual(
    plain(
      readDecommission({
        decommissionedOn: "2026-03-04",
        decommissionReason: " Dañada en el incendio ",
      }),
    ),
    {
      decommissionedOn: "2026-03-04",
      decommissionReason: "Dañada en el incendio",
    },
  );
  // Anything else that was sent is ignored.
  assert.deepEqual(
    plain(
      readDecommission({
        decommissionedOn: "2026-03-04",
        decommissionReason: "x",
        state: "OPERATIVO",
        id: "x",
      }),
    ),
    { decommissionedOn: "2026-03-04", decommissionReason: "x" },
  );
  for (const sent of [
    {},
    { decommissionedOn: "2026-03-04" },
    { decommissionReason: "x" },
    { decommissionedOn: null, decommissionReason: "x" },
    { decommissionedOn: "2026-03-04", decommissionReason: null },
    { decommissionedOn: 20260304, decommissionReason: "x" },
    { decommissionedOn: "2026-03-04", decommissionReason: 7 },
    { decommissionedOn: ["2026-03-04"], decommissionReason: "x" },
    { decommissionedOn: "2026-03-04", decommissionReason: { text: "x" } },
  ])
    assert.equal(readDecommission(sent), null, JSON.stringify(sent));
});

test("the date must be a day that exists", () => {
  const { readDecommission } = rules();
  for (const day of [
    "",
    "2026-02-30",
    "2026-13-01",
    "2026-3-4",
    "04-03-2026",
    "2026-03-04T00:00:00Z",
    " 2026-03-04",
    "0999-12-31",
  ])
    assert.equal(
      readDecommission({ decommissionedOn: day, decommissionReason: "x" }),
      null,
      JSON.stringify(day),
    );
  assert.notEqual(
    readDecommission({
      decommissionedOn: "2024-02-29",
      decommissionReason: "x",
    }),
    null,
  );
});

test("the reason is one to 500 characters that can be seen", () => {
  const { readDecommission } = rules();
  const reasonOf = (text) =>
    readDecommission({
      decommissionedOn: "2026-03-04",
      decommissionReason: text,
    });
  assert.equal(reasonOf("a".repeat(500)).decommissionReason.length, 500);
  assert.equal(reasonOf("a".repeat(501)), null);
  // Characters, not the units a string is counted in.
  assert.notEqual(reasonOf("🔥".repeat(500)), null);
  assert.equal(reasonOf("🔥".repeat(501)), null);
  // The counting is done on what is stored: trimmed, and composed.
  assert.notEqual(reasonOf(` ${"a".repeat(500)} `), null);
  assert.equal(
    reasonOf("Pitón").decommissionReason,
    "Pitón",
    "composed, as typed apart",
  );
  // Lines are kept: a reason may need more than one.
  assert.equal(
    reasonOf("Primero\nSegundo").decommissionReason,
    "Primero\nSegundo",
  );
  for (const text of [
    "",
    "   ",
    "\n\n",
    "​",
    "a\u0000b",
    "a\tb",
    "a\rb",
    "a b",
    "a\ud800b",
  ])
    assert.equal(reasonOf(text), null, JSON.stringify(text));
});

test("the day of a baja is not in the future nor before the acquisition", () => {
  const { allowsDecommissionOn } = rules();
  const today = "2026-03-04";
  assert.equal(allowsDecommissionOn("2026-03-04", { today }), true);
  assert.equal(allowsDecommissionOn("2026-03-03", { today }), true);
  assert.equal(allowsDecommissionOn("2026-03-05", { today }), false);
  assert.equal(allowsDecommissionOn("2027-01-01", { today }), false);
  const acquired = { today, acquisitionDate: "2020-03-01" };
  assert.equal(allowsDecommissionOn("2020-03-01", acquired), true);
  assert.equal(allowsDecommissionOn("2020-03-02", acquired), true);
  assert.equal(allowsDecommissionOn("2020-02-29", acquired), false);
  // Without an acquisition date there is nothing to be before.
  assert.equal(
    allowsDecommissionOn("1000-01-01", { today, acquisitionDate: null }),
    true,
  );
});
