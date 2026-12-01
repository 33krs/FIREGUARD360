// Where someone who had to sign in was going. Only a scanned QR code is kept,
// so signing in anywhere else goes where it always has. It travels in the
// history entry, which a link from outside cannot set, and is checked again
// when read.
import { isRecord } from "../api/answers.ts";

/** The address of a QR code, and nothing that could lead anywhere else. */
const SCAN = /^\/q\/[A-Za-z0-9_-]+$/;

export interface WayBack {
  back: string;
  /** Whose session ended there; null when there was none to end. */
  account: string | null;
}

export function readWayBack(state: unknown): WayBack | undefined {
  if (!isRecord(state)) return undefined;
  const { back, account } = state;
  if (typeof back !== "string" || !SCAN.test(back)) return undefined;
  if (account !== null && typeof account !== "string") return undefined;
  return { back, account };
}

/** What to carry to the sign-in screen from `path`, if anything. */
export const wayBackFrom = (path: string, account: string | null) =>
  readWayBack({ back: path, account });

/** The way back of someone whose session ended is not for someone else. */
export function isAnothersWayBack(state: unknown, account: string): boolean {
  const owner = readWayBack(state)?.account;
  return typeof owner === "string" && owner !== account;
}
