// The one place where the session, and with it the account, changes. Everything
// else cached was read for that account and is dropped with it, so nothing of
// one account is ever shown to another.
import type { QueryClient } from "@tanstack/react-query";
import { ApiError, request } from "../api/http.ts";
import {
  accountId,
  followSession,
  sessionFromAnswer,
  type Session,
} from "./session.ts";

export const SESSION_KEY = ["session"] as const;

async function readSession(): Promise<Session> {
  const response = await request("/api/v1/session");
  const body: unknown = await response.json().catch(() => undefined);
  return sessionFromAnswer(response.status, body);
}

/** Queries read for the account, and the changes sent in its name. */
function forgetAccountData(client: QueryClient): void {
  client.removeQueries({
    predicate: (query) => query.queryKey[0] !== SESSION_KEY[0],
  });
  client.getMutationCache().clear();
}

export const sessionQuery = {
  queryKey: SESSION_KEY,
  queryFn: async ({ client }: { client: QueryClient }): Promise<Session> => {
    const next = await readSession();
    const previous = client.getQueryData<Session>(SESSION_KEY);
    if (accountId(previous) !== accountId(next)) forgetAccountData(client);
    return followSession(previous, next);
  },
};

export async function signIn(
  client: QueryClient,
  credentials: { email: string; password: string },
): Promise<void> {
  const response = await request("/api/v1/login", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(credentials),
  });
  if (!response.ok) throw new ApiError(response.status);
  // Whoever this is gets asked again, with nothing kept from before, not even
  // an answer still on its way. The credentials are not kept either.
  await client.cancelQueries();
  client.removeQueries();
  client.getMutationCache().clear();
}

export async function signOut(client: QueryClient): Promise<void> {
  const response = await request("/api/v1/logout", { method: "POST" });
  // 403 answers both a session already gone and a refused request, and only the
  // first one is signed out.
  const closed =
    response.ok ||
    (response.status === 403 && (await readSession()).status === "signed-out");
  if (!closed) throw new ApiError(response.status);
  await client.cancelQueries();
  forgetAccountData(client);
  const signedOut: Session = { status: "signed-out", ended: false };
  client.setQueryData(SESSION_KEY, signedOut);
}
