import type { SessionAnswer } from "@fireguard/shared";
import type { Client } from "../api/client.ts";

/** Where the token is kept between openings of the app. */
export interface TokenStore {
  read(): Promise<string | null>;
  save(token: string): Promise<void>;
  clear(): Promise<void>;
}

export type AppSession =
  | ({ status: "signed-in" } & SessionAnswer)
  | { status: "signed-out"; ended: boolean }
  /** There is a token, and the server could not be asked about it. */
  | { status: "unreachable" };

const SIGNED_OUT: AppSession = { status: "signed-out", ended: false };

/** What the kept token is good for now. */
export async function restoreSession(
  api: Client,
  store: TokenStore,
): Promise<AppSession> {
  const token = await store.read().catch(() => null);
  if (!token) return SIGNED_OUT;
  let answer: SessionAnswer | null;
  try {
    answer = await api.readSession(token);
  } catch {
    // Not refused, only not answered: the token is kept, to ask again.
    return { status: "unreachable" };
  }
  if (answer) return { status: "signed-in", ...answer };
  await store.clear().catch(() => {});
  return { status: "signed-out", ended: true };
}

/** A refused sign-in throws, and keeps nothing. */
export async function startSession(
  api: Client,
  store: TokenStore,
  email: string,
  password: string,
): Promise<AppSession> {
  await store.save(await api.signIn(email, password));
  return restoreSession(api, store);
}

/**
 * The phone forgets the token whether or not the server could be told: one it
 * was not told about ends by itself, unused.
 */
export async function endSession(
  api: Client,
  store: TokenStore,
): Promise<AppSession> {
  const token = await store.read().catch(() => null);
  if (token) await api.signOut(token).catch(() => {});
  await store.clear();
  return SIGNED_OUT;
}
