// Calendar days, as `YYYY-MM-DD`.
const DAY = /^([1-9]\d{3})-(\d{2})-(\d{2})$/;
/** The day on the clock of the person who asks, as `YYYY-MM-DD`. */
export function dayOf(date: Date): string {
  const pad = (number: number, digits = 2) =>
    String(number).padStart(digits, "0");
  return `${pad(date.getFullYear(), 4)}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** Whether the text is a day of the calendar, such as 2026-02-28. */
export function isCalendarDay(text: string): boolean {
  const parts = DAY.exec(text);
  if (!parts) return false;
  const [year, month, day] = parts.slice(1).map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}
