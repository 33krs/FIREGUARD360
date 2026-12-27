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
  readHistory,
  readPeople,
  readPlaces,
  type Asset,
  type Holder,
  type SessionAnswer,
} from "@fireguard/shared";
import type { Reader } from "../api/client.ts";

type Ask = <Value>(path: string, read: Reader<Value>) => Promise<Value>;

/** The part of an `expo-sqlite` database the copy uses. */
export interface CopyStatements {
  runAsync(sql: string, params: string[]): Promise<unknown>;
  getFirstAsync<Row>(sql: string, params: string[]): Promise<Row | null>;
  getAllAsync<Row>(sql: string, params: string[]): Promise<Row[]>;
}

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
   * Takes the copy of an organization anew, whole, or leaves the one there.
   * Answers when the one there was taken.
   */
  take(
    accountId: string,
    organizationId: string,
    ask: Ask,
  ): Promise<string | null>;
  takenAt(accountId: string, organizationId: string): Promise<string | null>;
  /** Undefined for an address the copy does not cover. */
  answer(accountId: string, path: string): Promise<Kept | undefined>;
}

/** For where there is nothing to keep a copy in. */
export const NO_COPY: Copy = {
  keptSession: async () => null,
  keepSession: async () => {},
  erase: async () => {},
  take: async () => null,
  takenAt: async () => null,
  answer: async () => undefined,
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

/** The asset as it is answered by itself. */
function alone(body: string) {
  const asset: Partial<CopiedAsset> = JSON.parse(body);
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
      await db.execAsync(SCHEMA);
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

  async function bodyAt(
    db: CopyStatements,
    organizationId: string,
    path: string,
  ): Promise<{ body: unknown } | undefined> {
    const [, assetId, part] = ASSET.exec(path) ?? [];
    if (assetId) {
      const body = await assetBody(db, organizationId, assetId);
      if (body === undefined) return undefined;
      // The current value is worked out by the server, on its own day.
      if (part === "/valuation") return { body: undefined };
      // No history is kept: only who holds it, which is what the app reads.
      if (part === "/movements")
        return {
          body: { holder: JSON.parse(body).holder, movements: [] },
        };
      return { body: { asset: alone(body) } };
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
          assets: rows.map(({ body }) => alone(body)),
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

  return {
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
        for (const table of ["session", ...OF_AN_ORGANIZATION])
          await statements.runAsync(`DELETE FROM ${table}`, []);
      }),

    async take(accountId, organizationId, ask) {
      const turn = ++takes;
      const base = `/organizations/${organizationId}`;
      try {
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
        const answers = [
          { path: `${base}/categories`, body: { categories } },
          { path: `${base}/places`, body: { places } },
          { path: `${base}/people`, body: { people } },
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
      }
      return takenAt(accountId, organizationId);
    },

    takenAt,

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
        const found = await bodyAt(db, organizationId, rest);
        return found && { takenAt: moment, ...found };
      }),
  };
}
