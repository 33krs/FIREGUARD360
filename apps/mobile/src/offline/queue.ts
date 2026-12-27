// What was recorded and the server has not taken: kept on the phone until it
// does, or until the person discards what it refused.
import type { Asset, Holder } from "@fireguard/shared";
import type { CopyStatements } from "./statements.ts";

export type ActionKind = "assignment" | "return" | "inspection";

/** What a form records. */
export interface NewAction {
  operationId: string;
  organizationId: string;
  assetId: string;
  kind: ActionKind;
  /** What is posted when it is sent at once, its operation included. */
  body: Record<string, unknown>;
  /** For an inspection: the texts of the items it answered, in order. */
  items?: string[];
  /** For an inspection: whether a critical item does not comply. */
  failed?: boolean;
}

export interface Refusal {
  status: number;
  /** The message the API gave, when it gave one. */
  reason?: string;
}

export interface Action extends NewAction {
  /** When it was done, by the phone's clock. */
  doneAt: number;
  /** For a movement: the last one of the asset the phone knew, or null. */
  after: string | null;
  /** The asset's code and name as the copy had them. */
  asset: string;
  status: "waiting" | "review" | "refused";
  refusal: Refusal | null;
  /**
   * While it waits: the status the server failed on it with, the last time it
   * was sent.
   */
  stuck?: number;
}

export interface Outbox {
  /**
   * Keeps one done now. `placed` is told, before anything else reads the queue,
   * whether others wait ahead of it.
   */
  add(
    accountId: string,
    action: NewAction,
    placed: (ahead: boolean) => void,
  ): Promise<void>;
  all(accountId: string): Promise<Action[]>;
  /** Not taken: why, and whether the web is to review it. */
  settle(
    operationId: string,
    status: "review" | "refused",
    refusal: Refusal,
  ): Promise<void>;
  /** The server took it: the copy knows it too, and it waits no more. */
  confirm(operationId: string): Promise<void>;
  remove(operationId: string): Promise<void>;
  /**
   * Notes the status the server failed on it with, or that nothing is known of
   * it any more. It waits, and only with a status can it be discarded.
   */
  hold(operationId: string, status?: number): Promise<void>;
  /**
   * Removes one that was not taken, or that the server fails on; the rest of
   * what waits is not discarded.
   */
  discard(operationId: string): Promise<void>;
}

/**
 * Apart from the copy's tables: signing out erases those, and what waits stays
 * for the account that did it.
 */
export const QUEUE_SCHEMA = `
CREATE TABLE IF NOT EXISTS queue (
  operation_id TEXT PRIMARY KEY NOT NULL,
  account_id TEXT NOT NULL,
  body TEXT NOT NULL
);
`;

/** The account's, in the order they were done. */
export async function actionsOf(
  statements: CopyStatements,
  accountId: string,
): Promise<Action[]> {
  const rows = await statements.getAllAsync<{ body: string }>(
    "SELECT body FROM queue WHERE account_id = ? ORDER BY rowid",
    [accountId],
  );
  return rows.map(({ body }) => JSON.parse(body));
}

export async function actionOf(
  statements: CopyStatements,
  operationId: string,
): Promise<Action | undefined> {
  const row = await statements.getFirstAsync<{ body: string }>(
    "SELECT body FROM queue WHERE operation_id = ?",
    [operationId],
  );
  return row ? JSON.parse(row.body) : undefined;
}

/** What of an asset an action changes. */
export interface Changeable {
  state: Asset["state"];
  placeId: string | null;
  containerId: string | null;
  holder: Holder | null;
  lastOperationId: string | null;
}

/** The asset as it is once the server takes what was done to it. */
export function applied<Value extends Changeable>(
  asset: Value,
  { kind, body, doneAt, operationId, failed }: Action,
): Value {
  if (kind === "inspection")
    return failed ? { ...asset, state: "EN_MANTENCION" } : asset;
  const moved = { ...asset, lastOperationId: operationId };
  const text = (field: string) =>
    typeof body[field] === "string" ? body[field] : null;
  if (kind === "assignment")
    return {
      ...moved,
      holder: {
        personId: text("personId") ?? "",
        since: new Date(doneAt).toISOString(),
        dueOn: text("dueOn"),
      },
    };
  const placeId = text("placeId");
  const containerId = text("containerId");
  // Naming neither, it goes back where it was kept.
  return {
    ...moved,
    holder: null,
    ...((placeId || containerId) && { placeId, containerId }),
  };
}
