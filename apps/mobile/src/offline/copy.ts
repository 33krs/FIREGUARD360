// What the phone keeps to work without signal. It answers the same addresses
// the server does, in the same shapes, so that what reads them does not have to
// know which of the two answered.
import {
  hasStrings,
  isAsset,
  isRecord,
  isSessionAnswer,
  listIn,
  readCategories,
  readChecklistOf,
  readAlerts,
  readAsset,
  readHistory,
  readPeople,
  readPlaces,
  type Asset,
  type Holder,
  type SessionAnswer,
} from "@fireguard/shared";
import type { Reader } from "../api/client.ts";
import {
  actionOf,
  actionsOf,
  applied,
  QUEUE_SCHEMA,
  type Action,
  type Outbox,
} from "./queue.ts";
import type { CopyStatements } from "./statements.ts";
import type { Dated } from "../reminders/plan.ts";

type Ask = <Value>(path: string, read: Reader<Value>) => Promise<Value>;

export interface CopyDatabase extends CopyStatements {
  execAsync(sql: string): Promise<void>;
  withExclusiveTransactionAsync(
    task: (statements: CopyStatements) => Promise<void>,
  ): Promise<void>;
}

/** What the copy says at an address, and when it was taken. */
export interface Kept {
  takenAt: string;
  /** Undefined for what the server answers and the copy never keeps. */
  body: unknown;
}

export interface Copy {
  /** The last session the server told, to open the app without signal. */
  keptSession(): Promise<SessionAnswer | null>;
  /** Keeps it, and drops what it no longer covers. */
  keepSession(session: SessionAnswer): Promise<void>;
  erase(): Promise<void>;
  /**
   * Takes the copy of an organization anew, whole, or leaves the one there and
   * says it failed. Answers when the one there was taken.
   */
  take(
    accountId: string,
    organizationId: string,
    ask: Ask,
    failed?: () => void,
  ): Promise<string | null>;
  takenAt(accountId: string, organizationId: string): Promise<string | null>;
  /** Undefined for an address the copy does not cover. */
  answer(accountId: string, path: string): Promise<Kept | undefined>;
  /** What waits to be sent, which the copy shows done. */
  outbox: Outbox;
  /** Whether the account is reminded of the organization's dates. */
  reminding(accountId: string, organizationId: string): Promise<boolean>;
  remind(accountId: string, organizationId: string, on: boolean): Promise<void>;
  /**
   * The assets of the copies the account is reminded of, with what waits to be
   * sent already done.
   */
  dated(accountId: string): Promise<Dated[]>;
  /**
   * Called before asking, and what it returns with the answer: notes what the
   * server says of an asset, so that what is recorded next goes by it, and not
   * by an older copy or by none.
   */
  learner(accountId: string, path: string): (body: unknown) => Promise<void>;
}

/** For where there is nothing to keep a copy in. */
export const NO_COPY: Copy = {
  keptSession: async () => null,
  keepSession: async () => {},
  erase: async () => {},
  take: async () => null,
  takenAt: async () => null,
  answer: async () => undefined,
  learner: () => async () => {},
  outbox: {
    add: async () => {
      throw new Error("There is nowhere to keep it");
    },
    all: async () => [],
    settle: async () => {},
    confirm: async () => {},
    hold: async () => {},
    remove: async () => {},
    discard: async () => {},
  },
  reminding: async () => false,
  remind: async () => {},
  dated: async () => [],
};

const SCHEMA = `
CREATE TABLE IF NOT EXISTS session (
  id TEXT PRIMARY KEY NOT NULL,
  body TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS copy (
  organization_id TEXT PRIMARY KEY NOT NULL,
  taken_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS answer (
  organization_id TEXT NOT NULL,
  path TEXT NOT NULL,
  body TEXT NOT NULL,
  PRIMARY KEY (organization_id, path)
);
CREATE TABLE IF NOT EXISTS asset (
  organization_id TEXT NOT NULL,
  id TEXT PRIMARY KEY NOT NULL,
  qr_token TEXT NOT NULL,
  category_id TEXT NOT NULL,
  state TEXT NOT NULL,
  body TEXT NOT NULL
);
`;
const OF_AN_ORGANIZATION = ["copy", "answer", "asset"];

/** Apart, as the queue: signing out keeps what each account chose. */
const REMINDING_SCHEMA = `
CREATE TABLE IF NOT EXISTS reminding (
  account_id TEXT NOT NULL,
  organization_id TEXT NOT NULL,
  PRIMARY KEY (account_id, organization_id)
);
`;

const WAITING_SCHEMA = SCHEMA + QUEUE_SCHEMA + REMINDING_SCHEMA;

/** An asset as the copy route answers it. */
interface CopiedAsset extends Asset {
  qrToken: string;
  holder: Holder | null;
  lastOperationId: string | null;
}

const isCopiedAsset = (value: unknown): value is CopiedAsset =>
  isAsset(value) &&
  hasStrings(value, "qrToken") &&
  isRecord(value) &&
  (value.lastOperationId === null ||
    typeof value.lastOperationId === "string") &&
  readHistory({ holder: value.holder, movements: [] }) !== undefined;

const readCopiedAssets = (body: unknown) =>
  listIn(body, "assets", isCopiedAsset);

/** What an answer about one asset says of what is kept of it. */
function saidOf(
  part: string | undefined,
  body: unknown,
): Partial<CopiedAsset> | undefined {
  if (part === undefined) return readAsset(body);
  const history = part === "/movements" ? readHistory(body) : undefined;
  if (!history) return undefined;
  // The newest comes first.
  const last = history.movements[0] as { operationId?: unknown } | undefined;
  const operationId = last ? last.operationId : null;
  return {
    holder: history.holder,
    ...((operationId === null || typeof operationId === "string") && {
      lastOperationId: operationId,
    }),
  };
}

/** The asset as it is answered by itself. */
function alone(copied: CopiedAsset) {
  const asset: Partial<CopiedAsset> = { ...copied };
  delete asset.holder;
  delete asset.lastOperationId;
  return asset;
}

const ORGANIZATION = /^\/organizations\/([^/?]+)(\/.+)$/;
const ASSET = /^\/assets\/([^/?]+)(\/movements|\/valuation)?$/;
const CARTS = /^\/assets\?categoryId=([^&]+)$/;
const LABEL = /^\/qr\/([^/?]+)$/;

export function createCopy(
  open: () => Promise<CopyDatabase>,
  now: () => number = Date.now,
): Copy {
  let database: Promise<CopyDatabase> | null = null;
  const opened = () =>
    (database ??= open().then(async (db) => {
      await db.execAsync(WAITING_SCHEMA);
      return db;
    })).catch((error: unknown) => {
      database = null;
      throw error;
    });
  // One thing at a time: the database refuses a write made while another is
  // being written, and erasing must not be refused.
  let queue: Promise<unknown> = Promise.resolve();
  function inTurn<Value>(task: (db: CopyDatabase) => Promise<Value>) {
    const next = queue.then(async () => task(await opened()));
    queue = next.catch(() => {});
    return next;
  }
  const write = (task: (statements: CopyStatements) => Promise<void>) =>
    inTurn((db) =>
      db.withExclusiveTransactionAsync(async (statements) => {
        // A row deleted is overwritten, as the names kept are not to outlive
        // it. Set here, as a transaction has a connection of its own.
        await statements.runAsync("PRAGMA secure_delete = ON", []);
        await task(statements);
      }),
    );

  // Takes asked for, and the one each organization's copy came from: a slow one
  // must not replace what a later one brought.
  let takes = 0;
  const writtenBy = new Map<string, number>();
  // When something done to each asset was last taken: an answer asked for
  // before that is older than what is kept.
  const takenOf = new Map<string, number>();
  // What the server said of an asset there is no copy of.
  const learned = new Map<string, Partial<CopiedAsset>>();
  const learnOf = (assetId: string, said: Partial<CopiedAsset>) =>
    learned.set(assetId, { ...learned.get(assetId), ...said });

  async function sessionIn(statements: CopyStatements) {
    const row = await statements.getFirstAsync<{ body: string }>(
      "SELECT body FROM session",
      [],
    );
    const session: unknown = row ? JSON.parse(row.body) : null;
    return isSessionAnswer(session) ? session : null;
  }

  async function forget(statements: CopyStatements, organizationId: string) {
    for (const table of OF_AN_ORGANIZATION)
      await statements.runAsync(
        `DELETE FROM ${table} WHERE organization_id = ?`,
        [organizationId],
      );
  }

  /** When the account's copy of the organization was taken, if it has one. */
  async function takenIn(
    statements: CopyStatements,
    accountId: string,
    organizationId: string,
  ) {
    if ((await sessionIn(statements))?.account.id !== accountId) return null;
    const row = await statements.getFirstAsync<{ taken_at: string }>(
      "SELECT taken_at FROM copy WHERE organization_id = ?",
      [organizationId],
    );
    return row?.taken_at ?? null;
  }

  const takenAt = (accountId: string, organizationId: string) =>
    inTurn((db) => takenIn(db, accountId, organizationId));

  async function assetBody(
    db: CopyStatements,
    organizationId: string,
    assetId: string,
  ) {
    const row = await db.getFirstAsync<{ body: string }>(
      "SELECT body FROM asset WHERE organization_id = ? AND id = ?",
      [organizationId, assetId],
    );
    return row?.body;
  }

  const keep = (
    statements: CopyStatements,
    organizationId: string,
    asset: CopiedAsset,
  ) =>
    statements.runAsync(
      "UPDATE asset SET category_id = ?, state = ?, body = ? WHERE organization_id = ? AND id = ?",
      [
        asset.categoryId,
        asset.state,
        JSON.stringify(asset),
        organizationId,
        asset.id,
      ],
    );

  /** The asset with what waits to be sent of it already done. */
  async function shownAsset(
    db: CopyStatements,
    accountId: string,
    organizationId: string,
    assetId: string,
  ) {
    const body = await assetBody(db, organizationId, assetId);
    if (body === undefined) return undefined;
    return (await actionsOf(db, accountId))
      .filter(
        (action) =>
          action.status === "waiting" &&
          action.organizationId === organizationId &&
          action.assetId === assetId,
      )
      .reduce<CopiedAsset>(
        (asset, action) => applied(asset, action),
        JSON.parse(body),
      );
  }

  async function bodyAt(
    db: CopyStatements,
    accountId: string,
    organizationId: string,
    path: string,
  ): Promise<{ body: unknown } | undefined> {
    const [, assetId, part] = ASSET.exec(path) ?? [];
    if (assetId) {
      const asset = await shownAsset(db, accountId, organizationId, assetId);
      if (asset === undefined) return undefined;
      // The current value is worked out by the server, on its own day.
      if (part === "/valuation") return { body: undefined };
      // No history is kept: only who holds it, which is what the app reads.
      if (part === "/movements")
        return { body: { holder: asset.holder, movements: [] } };
      return { body: { asset: alone(asset) } };
    }
    const [, categoryId] = CARTS.exec(path) ?? [];
    if (categoryId) {
      // As the server lists them: without the retired ones.
      const rows = await db.getAllAsync<{ body: string }>(
        "SELECT body FROM asset WHERE organization_id = ? AND category_id = ? AND state <> ?",
        [organizationId, categoryId, "DE_BAJA"],
      );
      return {
        body: {
          assets: rows.map(({ body }) => alone(JSON.parse(body))),
          containers: [],
          nextCursor: null,
        },
      };
    }
    const row = await db.getFirstAsync<{ body: string }>(
      "SELECT body FROM answer WHERE organization_id = ? AND path = ?",
      [organizationId, path],
    );
    return row ? { body: JSON.parse(row.body) } : undefined;
  }

  const save = (statements: CopyStatements, action: Action) =>
    statements.runAsync("UPDATE queue SET body = ? WHERE operation_id = ?", [
      JSON.stringify(action),
      action.operationId,
    ]);
  const drop = (statements: CopyStatements, operationId: string) =>
    statements.runAsync("DELETE FROM queue WHERE operation_id = ?", [
      operationId,
    ]);

  const outbox: Outbox = {
    add: (accountId, action, placed) =>
      write(async (statements) => {
        const waiting = (await actionsOf(statements, accountId)).filter(
          ({ status }) => status === "waiting",
        );
        const body = await assetBody(
          statements,
          action.organizationId,
          action.assetId,
        );
        const known: Partial<CopiedAsset> = body
          ? JSON.parse(body)
          : (learned.get(action.assetId) ?? {});
        // The one before it, or the last the copy knows of.
        const before = waiting
          .filter(
            ({ assetId, kind }) =>
              assetId === action.assetId && kind !== "inspection",
          )
          .at(-1);
        const kept: Action = {
          ...action,
          doneAt: now(),
          after:
            action.kind === "inspection"
              ? null
              : (before?.operationId ?? known.lastOperationId ?? null),
          asset: known.code ? `${known.code} ${known.name}` : "",
          status: "waiting",
          refusal: null,
        };
        await statements.runAsync(
          "INSERT INTO queue (operation_id, account_id, body) VALUES (?, ?, ?)",
          [action.operationId, accountId, JSON.stringify(kept)],
        );
        // One the server fails on holds back only what is of its asset.
        const held = new Set(
          waiting.filter(({ stuck }) => stuck).map(({ assetId }) => assetId),
        );
        placed(
          waiting.some(
            ({ assetId }) => assetId === action.assetId || !held.has(assetId),
          ),
        );
      }),

    all: (accountId) => inTurn((db) => actionsOf(db, accountId)),

    settle: (operationId, status, refusal) =>
      write(async (statements) => {
        const action = await actionOf(statements, operationId);
        if (action) await save(statements, { ...action, status, refusal });
      }),

    confirm: (operationId) =>
      write(async (statements) => {
        const action = await actionOf(statements, operationId);
        if (!action) return;
        const { organizationId, assetId, kind } = action;
        const body = await assetBody(statements, organizationId, assetId);
        if (body !== undefined)
          await keep(
            statements,
            organizationId,
            applied<CopiedAsset>(JSON.parse(body), action),
          );
        else if (kind !== "inspection")
          learnOf(assetId, { lastOperationId: operationId });
        // A copy still being taken may have been asked for before this.
        writtenBy.set(organizationId, ++takes);
        takenOf.set(assetId, takes);
        await drop(statements, operationId);
      }),

    hold: (operationId, stuck) =>
      write(async (statements) => {
        const action = await actionOf(statements, operationId);
        if (action) await save(statements, { ...action, stuck });
      }),

    remove: (operationId) =>
      write(async (statements) => {
        await drop(statements, operationId);
      }),

    discard: (operationId) =>
      write(async (statements) => {
        const action = await actionOf(statements, operationId);
        if (!action || (action.status === "waiting" && !action.stuck)) return;
        await drop(statements, operationId);
        // After a server error it was never recorded: what came after it goes
        // after what it did. An answer that could not be read may be of one
        // that was.
        if (action.status !== "waiting" || action.stuck !== 500) return;
        const rows = await statements.getAllAsync<{ body: string }>(
          "SELECT body FROM queue",
          [],
        );
        for (const later of rows.map(({ body }): Action => JSON.parse(body)))
          if (later.after === operationId)
            await save(statements, { ...later, after: action.after });
      }),
  };

  return {
    outbox,
    reminding: (accountId, organizationId) =>
      inTurn(async (db) =>
        Boolean(
          await db.getFirstAsync(
            "SELECT 1 AS found FROM reminding WHERE account_id = ? AND organization_id = ?",
            [accountId, organizationId],
          ),
        ),
      ),
    remind: (accountId, organizationId, on) =>
      write(async (statements) => {
        await statements.runAsync(
          on
            ? "INSERT OR IGNORE INTO reminding (account_id, organization_id) VALUES (?, ?)"
            : "DELETE FROM reminding WHERE account_id = ? AND organization_id = ?",
          [accountId, organizationId],
        );
      }),
    dated: (accountId) =>
      inTurn(async (db) => {
        if ((await sessionIn(db))?.account.id !== accountId) return [];
        const waiting = (await actionsOf(db, accountId)).filter(
          ({ status }) => status === "waiting",
        );
        const rows = await db.getAllAsync<{ body: string }>(
          "SELECT asset.body FROM asset JOIN reminding ON reminding.organization_id = asset.organization_id WHERE reminding.account_id = ?",
          [accountId],
        );
        return rows.map(({ body }) => {
          const asset: CopiedAsset = JSON.parse(body);
          return waiting
            .filter(({ assetId }) => assetId === asset.id)
            .reduce<CopiedAsset>(
              (shown, action) => applied(shown, action),
              asset,
            );
        });
      }),
    keptSession: () => inTurn((db) => sessionIn(db)),

    keepSession: ({ account, organizations }) =>
      write(async (statements) => {
        const before = await sessionIn(statements);
        const copies = await statements.getAllAsync<{
          organization_id: string;
        }>("SELECT organization_id FROM copy", []);
        for (const { organization_id: id } of copies)
          if (
            before?.account.id !== account.id ||
            !organizations.some((organization) => organization.id === id)
          )
            await forget(statements, id);
        await statements.runAsync(
          "INSERT OR REPLACE INTO session (id, body) VALUES ('last', ?)",
          [JSON.stringify({ account, organizations })],
        );
      }),

    erase: () =>
      write(async (statements) => {
        learned.clear();
        for (const table of ["session", ...OF_AN_ORGANIZATION])
          await statements.runAsync(`DELETE FROM ${table}`, []);
      }),

    async take(accountId, organizationId, ask, failed) {
      const turn = ++takes;
      const base = `/organizations/${organizationId}`;
      try {
        // Nothing recorded depends on the warnings: the rest does not wait for
        // them to be asked, and without them the copy is still taken.
        const warnings = ask(`${base}/alerts`, readAlerts).catch(() => null);
        const [assets, categories, places, people] = await Promise.all([
          ask(`${base}/offline/assets`, readCopiedAssets),
          ask(`${base}/categories`, readCategories),
          ask(`${base}/places`, readPlaces),
          ask(`${base}/people`, readPeople),
        ]);
        const checklists = await Promise.all(
          categories.map(async ({ id }) => ({
            path: `${base}/maintenance/checklists/${id}`,
            body: {
              checklist: await ask(
                `${base}/maintenance/checklists/${id}`,
                readChecklistOf,
              ),
            },
          })),
        );
        const alerts = await warnings;
        const answers = [
          { path: `${base}/categories`, body: { categories } },
          { path: `${base}/places`, body: { places } },
          { path: `${base}/people`, body: { people } },
          ...(alerts ? [{ path: `${base}/alerts`, body: { alerts } }] : []),
          ...checklists,
        ];
        const moment = new Date(now()).toISOString();
        await write(async (statements) => {
          // Signed out, another account or no longer a member, while it was
          // being asked for.
          const kept = await sessionIn(statements);
          if (
            kept?.account.id !== accountId ||
            !kept.organizations.some(({ id }) => id === organizationId)
          )
            return;
          if (turn < (writtenBy.get(organizationId) ?? 0)) return;
          writtenBy.set(organizationId, turn);
          await forget(statements, organizationId);
          await statements.runAsync(
            "INSERT INTO copy (organization_id, taken_at) VALUES (?, ?)",
            [organizationId, moment],
          );
          for (const { path, body } of answers)
            await statements.runAsync(
              "INSERT INTO answer (organization_id, path, body) VALUES (?, ?, ?)",
              [organizationId, path.slice(base.length), JSON.stringify(body)],
            );
          for (const asset of assets)
            await statements.runAsync(
              "INSERT INTO asset (organization_id, id, qr_token, category_id, state, body) VALUES (?, ?, ?, ?, ?, ?)",
              [
                organizationId,
                asset.id,
                asset.qrToken,
                asset.categoryId,
                asset.state,
                JSON.stringify(asset),
              ],
            );
        });
      } catch {
        // Not all of it came, or it could not be written: the one there stays.
        failed?.();
      }
      return takenAt(accountId, organizationId);
    },

    takenAt,

    learner(accountId, path) {
      const turn = takes;
      return async (body) => {
        const [, organizationId, rest] = ORGANIZATION.exec(path) ?? [];
        const [, assetId, part] = ASSET.exec(rest ?? "") ?? [];
        const said = assetId ? saidOf(part, body) : undefined;
        if (!said) return;
        await write(async (statements) => {
          if ((takenOf.get(assetId) ?? 0) > turn) return;
          if ((await sessionIn(statements))?.account.id !== accountId) return;
          const kept = await assetBody(statements, organizationId, assetId);
          if (kept === undefined) learnOf(assetId, said);
          else
            await keep(statements, organizationId, {
              ...JSON.parse(kept),
              ...said,
            });
        });
      };
    },

    answer: (accountId, path) =>
      inTurn(async (db) => {
        const [, token] = LABEL.exec(path) ?? [];
        if (token) {
          const row = await db.getFirstAsync<{
            organization_id: string;
            id: string;
          }>("SELECT organization_id, id FROM asset WHERE qr_token = ?", [
            token,
          ]);
          if (!row) return undefined;
          const moment = await takenIn(db, accountId, row.organization_id);
          const body = {
            organizationId: row.organization_id,
            assetId: row.id,
          };
          return moment ? { takenAt: moment, body } : undefined;
        }
        const [, organizationId, rest] = ORGANIZATION.exec(path) ?? [];
        if (!organizationId) return undefined;
        const moment = await takenIn(db, accountId, organizationId);
        if (!moment) return undefined;
        const found = await bodyAt(db, accountId, organizationId, rest);
        return found && { takenAt: moment, ...found };
      }),
  };
}
