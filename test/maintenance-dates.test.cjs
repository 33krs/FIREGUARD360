const test = require("node:test");
const assert = require("node:assert/strict");
const { load } = require("../scripts/fixtures/inventory-load.cjs");

const { addDays, addMonths, calendarDayIn, isFutureDay } = load(
  "modules/mantenciones/dominio/dates.ts",
);

test("U-04: a month added to the end of a longer month lands on the end of the shorter one", () => {
  for (const [day, months, expected] of [
    // S7.1: 31/01 + 1 mes = 28/02.
    ["2026-01-31", 1, "2026-02-28"],
    ["2028-01-31", 1, "2028-02-29"],
    ["2026-03-31", 1, "2026-04-30"],
    ["2026-08-31", 1, "2026-09-30"],
    ["2026-01-30", 1, "2026-02-28"],
    ["2026-01-29", 1, "2026-02-28"],
    ["2026-01-28", 1, "2026-02-28"],
    // A day that exists in the month it lands on stays the same.
    ["2026-12-15", 1, "2027-01-15"],
    ["2026-01-15", 6, "2026-07-15"],
    ["2026-07-31", 6, "2027-01-31"],
    // A year, five years, and a leap day.
    ["2026-06-30", 12, "2027-06-30"],
    ["2026-06-30", 60, "2031-06-30"],
    ["2024-02-29", 1, "2024-03-29"],
    ["2024-02-29", 12, "2025-02-28"],
    ["2024-02-29", 48, "2028-02-29"],
    ["2026-01-31", 13, "2027-02-28"],
    ["2026-05-31", 9, "2027-02-28"],
  ])
    assert.equal(addMonths(day, months), expected, `${day} + ${months}`);
});

test("U-04: the months are added to the day given, never to a day already clamped", () => {
  // Twice one month is not two months from the end of February.
  assert.equal(addMonths(addMonths("2026-01-31", 1), 1), "2026-03-28");
  assert.equal(addMonths("2026-01-31", 2), "2026-03-31");
});

test("U-04: a day past the last one a date can have is the last one", () => {
  assert.equal(addMonths("9999-12-31", 1), "9999-12-31");
  assert.equal(addMonths("9999-06-15", 12), "9999-12-31");
  assert.equal(addDays("9999-12-31", 1), "9999-12-31");
  assert.equal(addMonths("9999-11-30", 1), "9999-12-30");
});

test("U-04: days are added as calendar days", () => {
  for (const [day, days, expected] of [
    ["2026-12-31", 1, "2027-01-01"],
    ["2028-02-28", 1, "2028-02-29"],
    ["2026-02-28", 1, "2026-03-01"],
    ["2026-01-01", 365, "2027-01-01"],
    ["2028-01-01", 366, "2029-01-01"],
    ["2026-04-04", 90, "2026-07-03"],
    ["2026-01-01", 36500, "2125-12-08"],
  ])
    assert.equal(addDays(day, days), expected, `${day} + ${days}`);
});

test("U-04: the day of an instant is the one in America/Santiago, not the UTC one", () => {
  for (const [instant, expected] of [
    // Summer, UTC-3: midnight there is 03:00 UTC.
    ["2026-12-05T02:59:59.999Z", "2026-12-04"],
    ["2026-12-05T03:00:00.000Z", "2026-12-05"],
    ["2026-12-05T01:00:00.000Z", "2026-12-04"],
    ["2026-12-05T23:59:59.999Z", "2026-12-05"],
    // Winter, UTC-4: midnight there is 04:00 UTC.
    ["2026-07-01T03:59:59.999Z", "2026-06-30"],
    ["2026-07-01T04:00:00.000Z", "2026-07-01"],
    // The end of summer time: the clock goes back at 03:00 UTC on 5 April,
    // from 24:00 to 23:00, so 23:30 happens twice and is still the 4th.
    ["2026-04-05T02:30:00.000Z", "2026-04-04"],
    ["2026-04-05T03:30:00.000Z", "2026-04-04"],
    ["2026-04-05T03:59:59.999Z", "2026-04-04"],
    ["2026-04-05T04:00:00.000Z", "2026-04-05"],
    // Its start: at 04:00 UTC on 6 September the clock goes from 00:00 to 01:00.
    ["2026-09-06T03:59:59.999Z", "2026-09-05"],
    ["2026-09-06T04:00:00.000Z", "2026-09-06"],
    // The end of a year there, while it is the next one in UTC.
    ["2027-01-01T02:59:59.999Z", "2026-12-31"],
    ["2027-01-01T03:00:00.000Z", "2027-01-01"],
  ])
    assert.equal(calendarDayIn(new Date(instant)), expected, instant);
});

test("U-04: a day is future only when it is after today", () => {
  assert.equal(isFutureDay("2026-12-06", "2026-12-05"), true);
  assert.equal(isFutureDay("2027-01-01", "2026-12-31"), true);
  assert.equal(isFutureDay("2026-12-05", "2026-12-05"), false);
  assert.equal(isFutureDay("2026-12-04", "2026-12-05"), false);
  assert.equal(isFutureDay("1999-01-01", "2026-12-05"), false);
});
