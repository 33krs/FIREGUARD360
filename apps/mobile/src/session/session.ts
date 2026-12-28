import type { SessionAnswer } from "@fireguard/shared";
import { ApiError, type Client, type Reader } from "../api/client.ts";
import { NO_COPY, type Copy } from "../offline/copy.ts";
import {
  arrange,
  NO_NOTIFIER,
  remindersFor,
  type Notifier,
} from "../reminders/plan.ts";
import type { Action, NewAction } from "../offline/queue.ts";
import { createSender, type Outcome } from "../offline/sender.ts";

/** A server that did not answer is not waited for again this soon. */
const UNANSWERED_MS = 30_000;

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

/** The reads of one screen. */
export interface Reading {
  ask: Ask;
  /** When the copy that answered any of them was taken; null if none did. */
  from(): string | null;
}

/** What the screens show, and the only way to change it. */
export interface SessionController {
  /** Null while the kept token is being checked. */
  current(): AppSession | null;
  subscribe(listener: () => void): () => void;
  /** Checks the kept token; also what trying again does. */
  open(): Promise<void>;
  signIn(email: string, password: string): Promise<void>;
  signOut(): Promise<void>;
  /** Asks the server, and the copy kept on the phone when it does not answer. */
  ask: Ask;
  reading(): Reading;
  /** Records what a form asks: sent now, or kept to be sent with signal. */
  record(action: NewAction): Promise<Outcome>;
  /** Sends what waits, without waiting out a server that did not answer. */
  sync(): Promise<void>;
  /** What the account has recorded and the server has not taken. */
  pending(): Action[];
  /** Forgets one the server did not take. */
  discard(operationId: string): Promise<void>;
  /**
   * Takes the copy of an organization anew, to read it without signal. Answers
   * when the one kept was taken.
   */
  takeCopy(organizationId: string, failed?: () => void): Promise<string | null>;
  /**
   * Whether this phone reminds the person of the organization's dates;
   * "blocked" when it was turned on and the phone no longer allows it.
   */
  reminding(organizationId: string): Promise<"on" | "off" | "blocked">;
  /** Turns that on or off; "denied" when the phone does not allow it. */
  remind(organizationId: string, on: boolean): Promise<"on" | "off" | "denied">;
}

export interface SessionOptions {
  copy?: Copy;
  now?: () => number;
  notifier?: Notifier;
}

export function createSessionController(
  api: Client,
  store: TokenStore,
  {
    copy = NO_COPY,
    now = Date.now,
    notifier = NO_NOTIFIER,
  }: SessionOptions = {},
): SessionController {
  let session: AppSession | null = null;
  let asked = 0;
  const listeners = new Set<() => void>();
  const notify = () => {
    for (const listener of listeners) listener();
  };
  const account = () =>
    session?.status === "signed-in" ? session.account.id : null;
  // The reminders are made to say what the copy says, one round at a time.
  let scheduling: Promise<void> = Promise.resolve();
  let nextRound: Promise<void> | null = null;
  let scheduled: string | null = null;
  function reschedule() {
    nextRound ??= scheduling = scheduling.then(async () => {
      nextRound = null;
      // While it is not known who is in, what was scheduled stays.
      if (!session || session.status === "unreachable") return;
      try {
        const accountId = account();
        const plan =
          accountId === null
            ? null
            : remindersFor(await copy.dated(accountId), now());
        const said = JSON.stringify(plan);
        if (said === scheduled) return;
        scheduled = null;
        // With nobody in, nothing is left of what was, arrived or not.
        await (plan ? arrange(notifier, plan) : notifier.clear());
        scheduled = said;
      } catch {
        // They are a help: the next change tries again.
      }
    });
    return nextRound;
  }
  // What waits for the account on screen, for the screens to tell.
  let pending: Action[] = [];
  async function refresh() {
    const accountId = account();
    if (accountId === null) return;
    const kept = await copy.outbox.all(accountId).catch(() => null);
    if (!kept || account() !== accountId) return;
    pending = kept;
    notify();
    void reschedule();
  }
  const show = (next: AppSession | null) => {
    const before = account();
    session = next;
    if (account() !== before) pending = [];
    notify();
    void refresh();
    void reschedule();
  };
  // When the server last gave no answer, unless it has answered since.
  let unanswered: number | null = null;
  // Whether what is shown is the kept session, which the server has not said yet.
  let fromKept = false;
  // The copy is a help: the session goes on without it if the phone fails.
  const failed = () => {};
  // What comes out is shown only if nothing else was asked for meanwhile: a
  // late answer must not undo what the person did since.
  async function settle(operation: () => Promise<AppSession>, orKept = true) {
    const turn = ++asked;
    let next = await operation();
    if (next === session) return;
    if (next.status === "unreachable" && orKept) {
      const kept = await copy.keptSession().catch(() => null);
      if (kept) {
        unanswered = now();
        fromKept = true;
        next = { status: "signed-in", ...kept };
      }
    } else if (turn !== asked) return;
    else if (next.status === "signed-in") {
      unanswered = null;
      fromKept = false;
      await copy.keepSession(next).catch(failed);
    } else if (next.status === "signed-out") {
      // A keychain that did not answer may answer next time: the copy stays.
      const gone =
        next.ended ||
        (await store.read().then(
          (token) => !token,
          () => false,
        ));
      if (gone && turn === asked) await copy.erase().catch(failed);
    }
    if (turn !== asked) return;
    const arriving = account() === null;
    show(next);
    // The server has just said who is in: what waits can go. A later check of
    // the session does not count, as a refusal of what is sent asks for one.
    if (arriving && next.status === "signed-in" && !fromKept)
      void sender.send();
  }
  // Several questions may be refused at once. One check answers for all: a
  // second one would find the token already forgotten, and say nothing ended.
  let checking: Promise<boolean> | null = null;
  /** Whether the server said who is signed in. */
  const checkAgain = () =>
    (checking ??= (async () => {
      let told = false;
      await settle(async () => {
        const next = await restoreSession(api, store);
        told = next.status !== "unreachable";
        // Not answered, it tells nothing: what is shown stays.
        return told ? next : (session ?? next);
      });
      return told;
    })().finally(() => {
      checking = null;
    }));

  // The server answers: it is asked for the session if it has not said it yet,
  // and what waits is sent, unless this answers the sending itself.
  function answered(byQueue: boolean) {
    unanswered = null;
    if (fromKept) void checkAgain();
    if (!byQueue) void sender.send();
  }

  async function withToken<Value>(
    run: (token: string) => Promise<Value>,
    byQueue = false,
  ) {
    const token = await store.read().catch(() => null);
    try {
      // No token is no session: the server would refuse. What waits is not
      // refused for that, as the keychain may answer next time.
      if (!token) throw new ApiError(byQueue ? null : 403);
      const value = await run(token);
      answered(byQueue);
      return value;
    } catch (error) {
      // A refusal is an answer too.
      if (token && error instanceof ApiError && error.status !== null)
        answered(byQueue);
      // Refused because the session ended, or not found as one who is no longer
      // a member is answered: the session says if so, and what may be kept.
      const status = error instanceof ApiError ? error.status : null;
      if (
        (status === 403 || status === 404) &&
        session?.status === "signed-in"
      ) {
        // What waits is not refused while the session cannot be asked about.
        if (!(await checkAgain()) && byQueue) throw new ApiError(null);
      }
      throw error;
    }
  }

  const askServer = <Value>(path: string, read: Reader<Value>) =>
    withToken((token) => api.get(token, path, read));
  /** Notes that the server gave no answer. */
  const heard = <Value>(asking: Promise<Value>) =>
    asking.catch((error: unknown) => {
      if (error instanceof ApiError && error.status === null)
        unanswered = now();
      throw error;
    });
  const takeCopy = async (organizationId: string, failed?: () => void) => {
    const accountId = account();
    if (accountId === null) return null;
    return copy
      .take(
        accountId,
        organizationId,
        (path, read) => heard(askServer(path, read)),
        failed,
      )
      .catch(() => null)
      .finally(() => void reschedule());
  };

  const quiet = () => unanswered !== null && now() - unanswered < UNANSWERED_MS;
  const sender = createSender({
    outbox: copy.outbox,
    account,
    quiet,
    now,
    changed: refresh,
    taken: (organizationId) => void takeCopy(organizationId),
    post: (accountId, path, body, read) =>
      withToken((token) => {
        // Another may have signed in since it was asked to be sent.
        if (account() !== accountId) throw new ApiError(null);
        return heard(api.post(token, path, body, read));
      }, true),
  });

  /** Asks the server, and has the copy note what it says. */
  async function askNoting<Value>(path: string, read: Reader<Value>) {
    const accountId = account();
    const learn = accountId === null ? null : copy.learner(accountId, path);
    let said: unknown;
    const value = await askServer(path, (body) => {
      said = body;
      return read(body);
    });
    if (learn && account() === accountId) await learn(said).catch(failed);
    return value;
  }

  /** Asks the server; without an answer, what the copy says. */
  async function answer<Value>(
    path: string,
    read: Reader<Value>,
    copied: (takenAt: string) => void,
  ): Promise<Value> {
    const fromCopy = async () => {
      if (session?.status !== "signed-in") return undefined;
      return copy.answer(session.account.id, path).catch(() => undefined);
    };
    const taken = (kept: { takenAt: string; body: unknown }) => {
      const value = read(kept.body);
      if (value !== undefined) copied(kept.takenAt);
      return value;
    };
    if (quiet()) {
      const kept = await fromCopy();
      if (kept) {
        const value = taken(kept);
        // Covered and not there: the copy never keeps it.
        if (value === undefined) throw new ApiError(null);
        return value;
      }
    }
    try {
      return await askNoting(path, read);
    } catch (error) {
      // No answer at all, or only that the server could not give one.
      const status = error instanceof ApiError ? error.status : 0;
      if (status !== null && status < 500) throw error;
      if (status === null) unanswered = now();
      const kept = await fromCopy();
      const value = kept && taken(kept);
      if (value === undefined) throw error;
      return value;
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
      settle(async () => {
        // What another session left must not open under this one.
        await copy.erase().catch(failed);
        return startSession(api, store, email, password);
      }, false),
    // The screen leaves first, so nothing is left to press while the phone
    // forgets the token.
    async signOut() {
      asked++;
      show(SIGNED_OUT);
      await Promise.all([endSession(api, store), copy.erase().catch(failed)]);
    },
    ask: <Value>(path: string, read: Reader<Value>) =>
      answer(path, read, () => {}),
    reading() {
      let from: string | null = null;
      return {
        ask: <Value>(path: string, read: Reader<Value>) =>
          answer(path, read, (takenAt) => {
            from = takenAt;
          }),
        from: () => from,
      };
    },
    async record(action) {
      const accountId = account();
      if (accountId === null) throw new ApiError(403);
      return sender.record(accountId, action);
    },
    sync() {
      unanswered = null;
      // Time passes with nothing else changing, and what the phone refused may
      // go through now.
      void reschedule();
      return sender.send();
    },
    pending: () => pending,
    async discard(operationId) {
      const stuck = pending.find(
        (action) => action.operationId === operationId && action.stuck,
      );
      await sender.discard(operationId);
      await refresh();
      // What waited behind it can go now.
      void sender.send();
      // It may have recorded one whose answer could not be read.
      if (stuck) void takeCopy(stuck.organizationId);
    },
    takeCopy,
    async reminding(organizationId) {
      const accountId = account();
      if (accountId === null) return "off";
      if (!(await copy.reminding(accountId, organizationId))) return "off";
      return (await notifier.allowed().catch(() => false)) ? "on" : "blocked";
    },
    async remind(organizationId, on) {
      const accountId = account();
      if (accountId === null) return "off";
      if (on && !(await notifier.allow().catch(() => false))) return "denied";
      await copy.remind(accountId, organizationId, on);
      await reschedule();
      return on ? "on" : "off";
    },
  };
}
