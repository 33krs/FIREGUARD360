/** Pure lockout rules; callers must serialize reads and writes across instances. */
export interface LoginLockout {
  failures: number;
  blockedUntil: number | null;
}

const MAX_FAILURES = 5;
const BLOCK_DURATION_MS = 15 * 60 * 1000;

export function isLocked(state: LoginLockout, now: number): boolean {
  return state.blockedUntil !== null && now < state.blockedUntil;
}

export function nextFailure(state: LoginLockout, now: number): LoginLockout {
  if (isLocked(state, now)) return state;
  const failures = (state.blockedUntil === null ? state.failures : 0) + 1;
  return {
    failures,
    blockedUntil: failures >= MAX_FAILURES ? now + BLOCK_DURATION_MS : null,
  };
}
