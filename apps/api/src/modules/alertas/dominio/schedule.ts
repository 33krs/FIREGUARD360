// When the alerts of a day are raised: from 07:00 on the wall of
// America/Santiago, whatever its offset is that day.

const RUN_HOUR = 7;

const santiago = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/Santiago",
  hourCycle: "h23",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
});

/**
 * The Santiago day whose run is due at an instant, or null before 07:00 there.
 * A server that was off at that hour runs when it comes back that day.
 */
export function runDayAt(instant: Date): string | null {
  const parts = Object.fromEntries(
    santiago.formatToParts(instant).map(({ type, value }) => [type, value]),
  );
  return Number(parts.hour) >= RUN_HOUR
    ? `${parts.year}-${parts.month}-${parts.day}`
    : null;
}
