// What the app did without signal and sends later says how long ago it was
// done: the phone counts it when it sends, and the server dates it with its own
// clock, so a phone set to the wrong time changes nothing.

/** Older than this, it is not taken. */
export const MAX_SECONDS_AGO = 30 * 24 * 60 * 60;

/**
 * When a queued action was done; null for one recorded at once, which says
 * nothing; undefined when what was said cannot be read.
 */
export function readDoneAt(
  secondsAgo: unknown,
  now: Date,
): Date | null | undefined {
  if (secondsAgo === undefined) return null;
  if (typeof secondsAgo !== "number" || !Number.isInteger(secondsAgo))
    return undefined;
  if (secondsAgo < 0 || secondsAgo > MAX_SECONDS_AGO) return undefined;
  return new Date(now.getTime() - secondsAgo * 1000);
}
