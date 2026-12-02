const test = require("node:test");
const assert = require("node:assert/strict");
const { load } = require("../scripts/fixtures/inventory-load.cjs");

// The web repeats the API's rules for a baja because the API's refusal does not
// say which field was wrong. This pins that the two never drift apart.
const api = () =>
  load("modules/inventario/dominio/asset-decommission.ts", {
    "./asset": load("modules/inventario/dominio/asset.ts", {
      "../../../common/display-name": load("common/display-name.ts"),
    }),
    "../../../common/display-name": load("common/display-name.ts"),
  });
const web = () =>
  import("../apps/web/src/inventory/assets/asset-decommission.ts");

const TODAY = "2026-03-04";
const typed = (fields) => (name) => fields[name] ?? "";

test("web and API agree on which reasons a baja can have", async () => {
  const { readDecommissionForm } = await web();
  const { readDecommission } = api();
  const agree = (typedReason) => {
    const reading = readDecommissionForm(
      typed({ decommissionedOn: TODAY, decommissionReason: typedReason }),
      new Set(),
      { today: TODAY, acquisitionDate: null },
    );
    const web = !reading.errors.decommissionReason;
    // What the web sends is what the API reads, and stores unchanged.
    const stored = readDecommission(reading.body);
    assert.equal(
      web,
      stored !== null,
      `reason ${JSON.stringify(typedReason.slice(0, 20))} (${typedReason.length} units)`,
    );
    if (stored)
      assert.equal(stored.decommissionReason, reading.body.decommissionReason);
  };
  // Every code point alone, between letters and padded: control characters,
  // separators, lone surrogates, zero-width and other ignorable ones.
  // Every one of the first plane, and every 17th of the others: the rules are
  // the same expressions on both sides, so each class of character is in the
  // sample without it taking seconds.
  for (let code = 0; code <= 0x10ffff; code += code < 0x10000 ? 1 : 17) {
    const character = String.fromCodePoint(code);
    for (const reason of [character, `a${character}b`, ` ${character} `])
      agree(reason);
  }
  for (const reason of [
    "a\r\nb",
    "\r\n a \r\n",
    "a\rb",
    "a".repeat(500),
    "a".repeat(501),
    "😀".repeat(500),
    "😀".repeat(501),
    `${"a".repeat(499)}😀`,
    `${"a".repeat(500)}😀`,
    "e\u0301".repeat(250),
    "e\u0301".repeat(251),
    "\u200b\u200c\u200d",
    "\u0301",
    "a\u2028b",
  ])
    agree(reason);
});

test("web and API agree on which days a baja can have", async () => {
  const { readDecommissionForm } = await web();
  const { readDecommission, allowsDecommissionOn } = api();
  const agree = (day, where) => {
    const reading = readDecommissionForm(
      typed({ decommissionedOn: day, decommissionReason: "x" }),
      new Set(),
      where,
    );
    const read = readDecommission(reading.body);
    const allowed =
      read !== null && allowsDecommissionOn(read.decommissionedOn, where);
    assert.equal(
      !reading.errors.decommissionedOn,
      allowed,
      `${day} ${JSON.stringify(where)}`,
    );
  };
  const malformed = [
    "",
    "2026-3-4",
    "04-03-2026",
    "2026-03-04T00:00",
    " 2026-03-04",
    "2026-03-04\n",
    "0999-12-31",
    "0000-01-01",
    "10000-01-01",
    "2026-02-30",
    "2026-13-01",
    "2026-00-10",
    "2026-01-00",
    "1900-02-29",
    "２０２６-01-01",
  ];
  const wheres = [
    { today: TODAY, acquisitionDate: null },
    { today: TODAY, acquisitionDate: "2026-03-04" },
    { today: TODAY, acquisitionDate: "2026-03-05" },
    { today: "9999-12-31", acquisitionDate: "1000-01-01" },
  ];
  for (const where of wheres) for (const day of malformed) agree(day, where);
  // Every 11th day of the calendar from 1000 to 9999.
  for (
    let time = Date.UTC(1000, 0, 1);
    time <= Date.UTC(9999, 11, 31);
    time += 11 * 86_400_000
  )
    agree(new Date(time).toISOString().slice(0, 10), wheres[3]);
  // The end of February, in the years that are leap and those that are not.
  for (const year of [1000, 1900, 2000, 2023, 2024, 2100, 2400, 9996, 9999])
    for (const day of ["02-28", "02-29", "03-01"])
      agree(`${year}-${day}`, wheres[3]);
  // Around today and the acquisition day.
  for (const where of wheres)
    for (const day of ["2026-03-03", "2026-03-04", "2026-03-05", "2026-03-06"])
      agree(day, where);
});
