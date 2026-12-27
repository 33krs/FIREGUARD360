// Sends what was recorded, one at a time and in the order it was done.
import {
  readInspectionOf,
  readMovement,
  type Inspection,
  type Movement,
} from "@fireguard/shared";
import { ApiError, type Reader } from "../api/client.ts";
import type { Action, NewAction, Outbox, Refusal } from "./queue.ts";

/** The server takes nothing older. */
const MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

/** What came of recording something; a refusal throws instead. */
export type Outcome =
  | { status: "sent"; value: Movement | Inspection }
  | { status: "waiting" }
  | { status: "review" };

export interface SenderOptions {
  outbox: Outbox;
  /** Posts as that account, and fails as with no answer if another is in. */
  post<Value>(
    accountId: string,
    path: string,
    body: object,
    read: Reader<Value>,
  ): Promise<Value>;
  /** Who is signed in. */
  account(): string | null;
  /** Whether the server gave no answer a moment ago. */
  quiet(): boolean;
  /** What waits changed. */
  changed(): Promise<void>;
  /** The server took something of the organization. */
  taken(organizationId: string): void;
  now(): number;
}

export interface Sender {
  /** Keeps it and sends it, after what was done before it. */
  record(accountId: string, action: NewAction): Promise<Outcome>;
  /** Sends what waits for whoever is signed in. */
  send(): Promise<void>;
  /** Discards one, once what comes of it is known if it is being sent. */
  discard(operationId: string): Promise<void>;
}

/** One whose form is still open: what comes of it is told there. */
interface Watch {
  /** Nothing waited ahead of it: it is sent as one done with signal. */
  direct: boolean;
  outcome?: Outcome;
  refused?: ApiError;
}

const pathOf = ({ kind, organizationId, assetId }: NewAction) =>
  kind === "inspection"
    ? `/organizations/${organizationId}/maintenance/inspections`
    : `/organizations/${organizationId}/assets/${assetId}/movements`;

const readerOf = ({ kind }: NewAction): Reader<Movement | Inspection> =>
  kind === "inspection" ? readInspectionOf : readMovement;

/** The server said no, and sending it again would not change that. */
const isRefusal = (error: unknown): error is ApiError & { status: number } =>
  error instanceof ApiError &&
  error.status !== null &&
  error.status >= 400 &&
  error.status < 500 &&
  error.status !== 408 &&
  error.status !== 429;

/**
 * The server failed on this one, and may still take others. Anything else
 * without an answer that settles it says the server cannot be asked.
 */
const failsOn = (error: unknown): error is ApiError & { status: number } =>
  error instanceof ApiError &&
  (error.status === 500 ||
    ((error.status === 200 || error.status === 201) && !error.blank));

export function createSender({
  outbox,
  post,
  account,
  quiet,
  changed,
  taken,
  now,
}: SenderOptions): Sender {
  const watched = new Map<string, Watch>();
  let running: Promise<void> = Promise.resolve();
  // The one being sent and when it is done with, and those being discarded.
  let sending: { operationId: string; done: Promise<unknown> } | null = null;
  const discarding = new Set<string>();
  // A round asked for and not begun yet: it covers whoever asks meanwhile.
  let next: Promise<void> | null = null;

  function send() {
    next ??= running = running.then(() => {
      next = null;
      // What could not be done is left waiting, for the next round.
      return round().catch(() => {});
    });
    return next;
  }

  async function round() {
    const accountId = account();
    if (accountId === null) return;
    const organizations = new Set<string>();
    // The assets of what the server failed on: the rest of theirs waits behind.
    const held = new Set<string>();
    try {
      for (;;) {
        const action = (await outbox.all(accountId)).find(
          ({ status, assetId }) => status === "waiting" && !held.has(assetId),
        );
        if (!action || account() !== accountId) return;
        // Being discarded: what is of its asset waits for that.
        if (discarding.has(action.operationId)) {
          held.add(action.assetId);
          continue;
        }
        const attempted = sendOne(accountId, action);
        sending = {
          operationId: action.operationId,
          done: attempted.catch(() => {}),
        };
        const came = await attempted;
        if (came === "stop") return;
        if (came === "held") held.add(action.assetId);
        // Taken or not, what the server has is not what the copy says.
        else organizations.add(action.organizationId);
      }
    } finally {
      for (const organizationId of organizations) taken(organizationId);
      await changed();
    }
  }

  /**
   * "done" when it waits no more; "held" when only what is of its asset waits
   * behind it; "stop" when all of it does.
   */
  async function sendOne(
    accountId: string,
    action: Action,
  ): Promise<"done" | "held" | "stop"> {
    const watch = watched.get(action.operationId);
    const late = !watch?.direct;
    if (late && now() - action.doneAt > MAX_AGE_MS) {
      const refusal = { status: 400, reason: "too-old" };
      await outbox.settle(action.operationId, "refused", refusal);
      return "done";
    }
    try {
      const value = await attempt(accountId, action, late);
      await outbox.confirm(action.operationId);
      if (watch) watch.outcome = { status: "sent", value };
      return "done";
    } catch (error) {
      // Signed out or another account: it stays for its own.
      const own = account() === accountId;
      if (own && failsOn(error)) {
        // Noting it helps the person; the round goes on without the note.
        await outbox.hold(action.operationId, error.status).catch(() => {});
        return "held";
      }
      if (!own || !isRefusal(error)) {
        // Nothing was said of it this time: it may have been taken.
        if (action.stuck) await outbox.hold(action.operationId).catch(() => {});
        return "stop";
      }
      const refusal: Refusal = {
        status: error.status,
        ...(error.reason !== undefined && { reason: error.reason }),
      };
      if (error.kept) {
        await outbox.settle(action.operationId, "review", refusal);
        if (watch) watch.outcome = { status: "review" };
      } else if (watch) {
        // The person is looking at the form: it says why, and nothing waits.
        await outbox.remove(action.operationId);
        watch.refused = error;
      } else await outbox.settle(action.operationId, "refused", refusal);
      return "done";
    }
  }

  function attempt(accountId: string, action: Action, late: boolean) {
    const body = late
      ? {
          ...action.body,
          secondsAgo: Math.max(0, Math.floor((now() - action.doneAt) / 1000)),
          ...(action.kind === "inspection"
            ? { items: action.items }
            : { after: action.after }),
        }
      : action.body;
    const once = () => post(accountId, pathOf(action), body, readerOf(action));
    return once().catch((error: unknown) => {
      // It may have been recorded in between: asked once more, which the server
      // answers with what it recorded.
      if (error instanceof ApiError && error.status === 409 && !error.kept)
        return once();
      throw error;
    });
  }

  return {
    send,
    async discard(operationId) {
      discarding.add(operationId);
      try {
        if (sending?.operationId === operationId) await sending.done;
        await outbox.discard(operationId);
      } finally {
        discarding.delete(operationId);
      }
    },
    async record(accountId, action) {
      const watch: Watch = { direct: false };
      try {
        await outbox.add(accountId, action, (ahead) => {
          watch.direct = !ahead;
          watched.set(action.operationId, watch);
        });
      } catch {
        // Nowhere to keep it: it is recorded as with signal only.
        watched.delete(action.operationId);
        const value = await post(
          accountId,
          pathOf(action),
          action.body,
          readerOf(action),
        );
        taken(action.organizationId);
        return { status: "sent", value };
      }
      try {
        await changed();
        if (!quiet()) await send();
        if (watch.refused) throw watch.refused;
        return watch.outcome ?? { status: "waiting" };
      } finally {
        watched.delete(action.operationId);
      }
    },
  };
}
