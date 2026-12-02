const test = require("node:test");
const assert = require("node:assert/strict");

const form = () =>
  import("../apps/web/src/inventory/assets/asset-decommission.ts");

const TODAY = "2026-03-04";
/** What a person typed, by field; the rest is empty. */
const typed = (fields) => (name) => fields[name] ?? "";
const read = async (fields, incomplete = [], where = {}) => {
  const { readDecommissionForm } = await form();
  return readDecommissionForm(typed(fields), new Set(incomplete), {
    today: TODAY,
    acquisitionDate: null,
    ...where,
  });
};
const ok = (reason) => ({
  decommissionedOn: TODAY,
  decommissionReason: reason,
});

test("web: a baja is read from the day and the reason, as the API takes them", async () => {
  assert.deepEqual(await read(ok("  Dañada en el incendio ")), {
    errors: {},
    body: {
      decommissionedOn: TODAY,
      decommissionReason: "Dañada en el incendio",
    },
  });
  // The day of a baja may be any before today, or today.
  assert.deepEqual(
    (await read({ ...ok("x"), decommissionedOn: "2020-02-29" })).errors,
    {},
  );
  // A reason is composed, as it is stored.
  assert.equal(
    (await read(ok("Pito\u0301n"))).body.decommissionReason,
    "Pit\u00f3n",
  );
});

test("web: the day of a baja must be a day that has come", async () => {
  const day = async (value, incomplete, where) =>
    (await read({ ...ok("x"), decommissionedOn: value }, incomplete, where))
      .errors.decommissionedOn;
  assert.equal(await day(""), "Escriba la fecha de la baja.");
  // A date typed only in part reads as empty; the browser knows better.
  assert.equal(
    await day("", ["decommissionedOn"]),
    "Escriba una fecha completa.",
  );
  for (const wrong of [
    "2026-3-4",
    "04-03-2026",
    "2026-03-04T00:00",
    " 2026-03-04",
    "0999-12-31",
    "2026-02-30",
    "2026-13-01",
    "2025-02-29",
  ])
    assert.equal(await day(wrong), "Escriba una fecha completa.", wrong);
  assert.equal(
    await day("2026-03-05"),
    "La fecha no puede ser posterior a hoy.",
  );
  assert.equal(
    await day("2027-01-01"),
    "La fecha no puede ser posterior a hoy.",
  );
  const acquired = { acquisitionDate: "2020-03-01" };
  assert.equal(await day("2020-03-01", [], acquired), undefined);
  assert.equal(
    await day("2020-02-29", [], acquired),
    "La fecha no puede ser anterior a la adquisición (01-03-2020).",
  );
});

test("web: the reason of a baja is one to 500 characters that can be seen", async () => {
  const reason = async (text) =>
    (await read(ok(text))).errors.decommissionReason;
  const MISSING = "Escriba el motivo de la baja.";
  const LONG = "Use hasta 500 caracteres.";
  const CHARACTERS = "Quite los caracteres que no se pueden guardar.";
  const UNREADABLE = "Escriba un motivo que se pueda leer.";
  for (const fine of [
    "a".repeat(500),
    // Characters, not the units a string is counted in.
    "🔥".repeat(500),
    ` ${"a".repeat(500)} `,
    "Primero\nSegundo",
  ])
    assert.equal(await reason(fine), undefined);
  for (const [text, problem] of [
    ["", MISSING],
    ["   ", MISSING],
    ["\n\n", MISSING],
    ["a".repeat(501), LONG],
    ["🔥".repeat(501), LONG],
    ["a\u0000b", CHARACTERS],
    ["a\tb", CHARACTERS],
    ["a\u2028b", CHARACTERS],
    ["a\u2029b", CHARACTERS],
    ["a\ud800b", CHARACTERS],
    ["\u200b", UNREADABLE],
    ["\u00a0\u200b\u2060", UNREADABLE],
  ])
    assert.equal(await reason(text), problem, JSON.stringify(text));
  // The browser sends a line break of a textarea as CR LF; the API takes LF.
  assert.equal(
    (await read(ok("Primero\r\nSegundo"))).body.decommissionReason,
    "Primero\nSegundo",
  );
});

test("web: a baja with something wrong sends nothing", async () => {
  const { errors } = await read({
    decommissionedOn: "2026-03-05",
    decommissionReason: "",
  });
  assert.deepEqual(Object.keys(errors).sort(), [
    "decommissionReason",
    "decommissionedOn",
  ]);
});

test("web: today is the day on the person's clock", async () => {
  const { dayOf } = await form();
  // A date made from its parts is in the zone of the one who asks.
  assert.equal(dayOf(new Date(2026, 2, 4, 23, 59)), "2026-03-04");
  assert.equal(dayOf(new Date(2026, 2, 4, 0, 0)), "2026-03-04");
  assert.equal(dayOf(new Date(2026, 11, 31, 12, 0)), "2026-12-31");
  assert.equal(dayOf(new Date(2026, 0, 1, 12, 0)), "2026-01-01");
});
