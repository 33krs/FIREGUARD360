// The calendar days maintenance is counted in. A day is `YYYY-MM-DD`, the day
// on the wall of America/Santiago; an instant is read there and never in UTC.
// Pure, so the same rules decide a plan's next day wherever they run.

/** The time zone every maintenance day is counted in. */
export const MAINTENANCE_ZONE = "America/Santiago";

const FIRST_YEAR = 1000;
const LAST_YEAR = 9999;

const zoneFormat = new Intl.DateTimeFormat("en-US", {
  timeZone: MAINTENANCE_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

const pad = (value: number, width: number) =>
  String(value).padStart(width, "0");

/** The day an instant falls on in America/Santiago. */
export function calendarDayIn(instant: Date): string {
  const parts = Object.fromEntries(
    zoneFormat.formatToParts(instant).map(({ type, value }) => [type, value]),
  );
  return `${pad(Number(parts.year), 4)}-${parts.month}-${parts.day}`;
}

const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;

function parts(day: string): [number, number, number] {
  const match = DAY.exec(day);
  if (!match) throw new Error(`Not a day: ${day}`);
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

const daysIn = (year: number, month: number) =>
  // Day 0 of the following month is the last day of this one.
  new Date(Date.UTC(year, month, 0)).getUTCDate();

/** A day, or the last one a date can have when it would pass it. */
function within(year: number, month: number, day: number): string {
  return year > LAST_YEAR
    ? `${LAST_YEAR}-12-31`
    : `${pad(year, 4)}-${pad(month, 2)}-${pad(day, 2)}`;
}

/**
 * The day that many months after, in the same place of the month, or the last
 * day of that month when it has no such day: 31/01 + 1 month is 28/02. Counted
 * from the day given, so the clamping of one addition never carries into the
 * next.
 */
export function addMonths(day: string, months: number): string {
  const [year, month, dayOfMonth] = parts(day);
  const counted = year * 12 + (month - 1) + months;
  const [toYear, toMonth] = [Math.floor(counted / 12), (counted % 12) + 1];
  return within(toYear, toMonth, Math.min(dayOfMonth, daysIn(toYear, toMonth)));
}

/** The day that many calendar days after. */
export function addDays(day: string, days: number): string {
  const [year, month, dayOfMonth] = parts(day);
  const moved = new Date(Date.UTC(year, month - 1, dayOfMonth + days));
  return within(
    moved.getUTCFullYear(),
    moved.getUTCMonth() + 1,
    moved.getUTCDate(),
  );
}

/** Whether a day is after today; days compare as the dates they are. */
export const isFutureDay = (day: string, today: string): boolean => day > today;

/** A day that exists, from year 1000 to 9999, written `YYYY-MM-DD`. */
export function calendarDay(raw: string): string | null {
  const match = DAY.exec(raw);
  if (!match) return null;
  const [year, month, day] = parts(raw);
  return year >= FIRST_YEAR &&
    year <= LAST_YEAR &&
    month >= 1 &&
    month <= 12 &&
    day >= 1 &&
    day <= daysIn(year, month)
    ? raw
    : null;
}
