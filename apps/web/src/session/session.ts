import { ApiError } from "../api/http.ts";

/** What `GET /api/v1/session` answers, as far as the web reads it. */
export interface Account {
  id: string;
  email: string;
}

export interface Organization {
  id: string;
  name: string;
  role: string;
}

export interface SignedIn {
  status: "signed-in";
  account: Account;
  organizations: Organization[];
}

export interface SignedOut {
  status: "signed-out";
  /** The server ended a session this page was using. */
  ended: boolean;
}

export type Session = SignedIn | SignedOut;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

const hasStrings = (value: unknown, ...fields: string[]) =>
  isRecord(value) && fields.every((field) => typeof value[field] === "string");

const isSignedIn = (body: unknown): body is Omit<SignedIn, "status"> =>
  isRecord(body) &&
  hasStrings(body.account, "id", "email") &&
  Array.isArray(body.organizations) &&
  body.organizations.every((organization) =>
    hasStrings(organization, "id", "name", "role"),
  );

/** What an answer of the session route means; anything else is an `ApiError`. */
export function sessionFromAnswer(status: number, body: unknown): Session {
  // The API answers 403, not 401, when there is no valid session.
  if (status === 403) return { status: "signed-out", ended: false };
  if (status !== 200 || !isSignedIn(body)) throw new ApiError(status);
  const { account, organizations } = body;
  return { status: "signed-in", account, organizations };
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
