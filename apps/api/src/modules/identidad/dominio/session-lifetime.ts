const DAY_MS = 24 * 60 * 60 * 1000;
const IDLE_LIMIT_MS = 30 * DAY_MS;
const ABSOLUTE_LIMIT_MS = 90 * DAY_MS;

/** Reject expired or inconsistent session timestamps; limits are exclusive. */
export function sessionIsValid(
  createdAt: Date,
  lastActiveAt: Date,
  now: Date,
): boolean {
  const created = createdAt.getTime();
  const active = lastActiveAt.getTime();
  const current = now.getTime();
  return (
    Number.isFinite(created) &&
    Number.isFinite(active) &&
    Number.isFinite(current) &&
    created <= active &&
    active <= current &&
    current - active < IDLE_LIMIT_MS &&
    current - created < ABSOLUTE_LIMIT_MS
  );
}
