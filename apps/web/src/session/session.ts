import {
  isSessionAnswer,
  type Account,
  type Organization,
  type SessionAnswer,
} from "@fireguard/shared";
import { ApiError } from "../api/http.ts";

export type { Account, Organization };

export interface SignedIn extends SessionAnswer {
  status: "signed-in";
}

export interface SignedOut {
  status: "signed-out";
  /** The server ended a session this page was using. */
  ended: boolean;
}

export type Session = SignedIn | SignedOut;

/** What an answer of the session route means; anything else is an `ApiError`. */
export function sessionFromAnswer(status: number, body: unknown): Session {
  // The API answers 403, not 401, when there is no valid session.
  if (status === 403) return { status: "signed-out", ended: false };
  if (status !== 200 || !isSessionAnswer(body)) throw new ApiError(status);
  const { account, organizations } = body;
  return { status: "signed-in", account, organizations };
}

/**
 * Nothing was sent in an account's name: the session is no longer that
 * account's, or, with a `cause`, it could not be asked whose it is.
 */
export class NotSent extends Error {
  constructor(cause?: unknown) {
    super("Nothing was sent", { cause });
    this.name = "NotSent";
  }
}

export const accountId = (session: Session | undefined) =>
  session?.status === "signed-in" ? session.account.id : null;

/** The new answer, told apart from the previous one when a session ended. */
export function followSession(
  previous: Session | undefined,
  next: Session,
): Session {
  if (next.status === "signed-in" || !previous) return next;
  const ended = previous.status === "signed-in" || previous.ended;
  return { status: "signed-out", ended };
}
