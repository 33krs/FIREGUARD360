import type { SessionAnswer } from "@fireguard/shared";
import { ApiError, type Client, type Reader } from "../api/client.ts";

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
  // A late answer: a sign-in made while the server was asked kept another token.
  if ((await store.read().catch(() => null)) === token)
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
 * Never waits for the server: the phone forgets the token and then tells it.
 * Untold, the forgotten token just expires there; if only the phone failed to
 * forget it, the server ends it.
 */
export async function endSession(
  api: Client,
  store: TokenStore,
): Promise<AppSession> {
  const token = await store.read().catch(() => null);
  await store.clear().catch(() => {});
  if (token) void api.signOut(token).catch(() => {});
  return SIGNED_OUT;
}

/** Reads from the API as the signed-in person. */
export type Ask = <Value>(path: string, read: Reader<Value>) => Promise<Value>;

/** Records something in the API as the signed-in person. */
export type Send = <Value>(
  path: string,
  body: object,
  read: Reader<Value>,
) => Promise<Value>;

/** What the screens show, and the only way to change it. */
export interface SessionController {
  /** Null while the kept token is being checked. */
  current(): AppSession | null;
  subscribe(listener: () => void): () => void;
  /** Checks the kept token; also what trying again does. */
  open(): Promise<void>;
  signIn(email: string, password: string): Promise<void>;
  signOut(): Promise<void>;
  ask: Ask;
  send: Send;
}

export function createSessionController(
  api: Client,
  store: TokenStore,
): SessionController {
  let session: AppSession | null = null;
  let asked = 0;
  const listeners = new Set<() => void>();
  const show = (next: AppSession | null) => {
    session = next;
    for (const listener of listeners) listener();
  };
  // What comes out is shown only if nothing else was asked for meanwhile: a
  // late answer must not undo what the person did since.
  async function settle(operation: () => Promise<AppSession>) {
    const turn = ++asked;
    const next = await operation();
    if (turn === asked) show(next);
  }
  // Several questions may be refused at once. One check answers for all: a
  // second one would find the token already forgotten, and say nothing ended.
  let checking: Promise<void> | null = null;
  const checkAgain = () =>
    (checking ??= settle(() => restoreSession(api, store)).finally(() => {
      checking = null;
    }));

  async function withToken<Value>(run: (token: string) => Promise<Value>) {
    const token = await store.read().catch(() => null);
    try {
      // No token is no session: the server would refuse.
      if (!token) throw new ApiError(403);
      return await run(token);
    } catch (error) {
      // Refused, perhaps because the session ended: that is then shown.
      const refused = error instanceof ApiError && error.status === 403;
      if (refused && session?.status === "signed-in") await checkAgain();
      throw error;
    }
  }

  return {
    current: () => session,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    open() {
      show(null);
      return settle(() => restoreSession(api, store));
    },
    signIn: (email, password) =>
      settle(() => startSession(api, store, email, password)),
    // The screen leaves first, so nothing is left to press while the phone
    // forgets the token.
    async signOut() {
      asked++;
      show(SIGNED_OUT);
      await endSession(api, store);
    },
    ask: <Value>(path: string, read: Reader<Value>) =>
      withToken((token) => api.get(token, path, read)),
    send: <Value>(path: string, body: object, read: Reader<Value>) =>
      withToken((token) => api.post(token, path, body, read)),
  };
}
