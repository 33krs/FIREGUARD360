// What a work order is made of and how it is asked for: preventive, for a plan,
// or corrective, with a reason; carried out on a day, or cancelled. Pure, like
// the rest of the domain.
import { Buffer } from "node:buffer";
import { calendarDay } from "./dates";
import type { Reading } from "./plan";

/** The kinds of order, as the API names them, and as the database keeps them. */
export const STORED_KINDS = {
  preventive: "PREVENTIVA",
  corrective: "CORRECTIVA",
} as const;

export type OrderKind = keyof typeof STORED_KINDS;
export type StoredKind = (typeof STORED_KINDS)[OrderKind];

export const KIND_NAMES = {
  PREVENTIVA: "preventive",
  CORRECTIVA: "corrective",
} as const satisfies Record<StoredKind, OrderKind>;

/** The states of an order, as the API names them, and as the database keeps them. */
export const STORED_STATUSES = {
  open: "ABIERTA",
  done: "REALIZADA",
  cancelled: "ANULADA",
} as const;

export type OrderStatus = keyof typeof STORED_STATUSES;
export type StoredStatus = (typeof STORED_STATUSES)[OrderStatus];

export const STATUS_NAMES = {
  ABIERTA: "open",
  REALIZADA: "done",
  ANULADA: "cancelled",
} as const satisfies Record<StoredStatus, OrderStatus>;

/** What the system says when it opens an order by itself. */
export const REASONS = {
  /** An asset created or imported already in maintenance. */
  NEW_ASSET: "Activo registrado en mantención",
  /** What the migration wrote for the assets that were already in it. */
  BEFORE_ORDERS: "Activo en mantención antes de las órdenes de trabajo",
} as const;

/** An order asked for: a day, if it is recorded as already carried out. */
export type OrderRequest =
  | {
      kind: "preventive";
      assetId: string;
      planId: string;
      /** `YYYY-MM-DD`, or null to open it. */
      doneOn: string | null;
    }
  | {
      kind: "corrective";
      assetId: string;
      reason: string;
      doneOn: string | null;
    };

export const MAX_REASON_LENGTH = 500;
/** Control characters, line and paragraph separators and lone surrogates. */
const FORBIDDEN = /[\p{Cc}\p{Zl}\p{Zp}\p{Cs}]/u;
/** A letter, number, punctuation mark or symbol. */
const GRAPHIC = /[\p{L}\p{N}\p{P}\p{S}]/u;
/** Drawn as nothing, even when it counts as a letter or a symbol. */
const IGNORABLE = /\p{Default_Ignorable_Code_Point}/u;

/**
 * Free text as stored, or null when it cannot be it: composed (NFC) and
 * trimmed, 1 to `max` characters of which at least one can be seen, and its
 * line breaks stay.
 */
export function visibleText(raw: string, max: number): string | null {
  const text = raw.normalize("NFC").trim();
  if (FORBIDDEN.test(text.replace(/\n/g, " "))) return null;
  const characters = Array.from(text);
  const visible = characters.some(
    (character) => GRAPHIC.test(character) && !IGNORABLE.test(character),
  );
  return visible && characters.length <= max ? text : null;
}

/**
 * The reason as stored, or null when it cannot be one. It has the limits of the
 * reason of a baja (inventario): 1 to 500 characters.
 */
export function reasonText(raw: string): string | null {
  return visibleText(raw, MAX_REASON_LENGTH);
}

/** A value left out or null: the field is not there. */
const absent = (value: unknown) => value === undefined || value === null;

/**
 * The day a request says it was done: null when it says none, undefined when
 * what it says cannot be a day. Whether it is behind us is not decided here.
 */
function day(value: unknown): string | null | undefined {
  if (absent(value)) return null;
  return (typeof value === "string" ? calendarDay(value) : null) ?? undefined;
}

/**
 * The order sent, as stored, or null when something is missing or cannot be it.
 * A field that does not belong to its kind is ignored.
 */
export function readOrder(
  sent: Readonly<Record<string, unknown>>,
  { id }: Reading,
): OrderRequest | null {
  const { kind } = sent;
  if (typeof kind !== "string" || !Object.hasOwn(STORED_KINDS, kind))
    return null;
  const assetId = id(sent.assetId);
  const doneOn = day(sent.doneOn);
  if (!assetId || doneOn === undefined) return null;
  if (kind === "preventive") {
    const planId = id(sent.planId);
    return planId ? { kind, assetId, planId, doneOn } : null;
  }
  const reason =
    typeof sent.reason === "string" ? reasonText(sent.reason) : null;
  return reason ? { kind: "corrective", assetId, reason, doneOn } : null;
}

/**
 * The day an open order was carried out, or null for today, which the
 * application knows. Null when what is sent cannot be a day.
 */
export function readCompletion(
  sent: Readonly<Record<string, unknown>>,
): { doneOn: string | null } | null {
  const doneOn = day(sent.doneOn);
  return doneOn === undefined ? null : { doneOn };
}

const FOUR_DIGIT_YEAR = /^[1-9]\d{3}-/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Where the page after an order starts, as text a client sends back. */
export function encodeCursor(openedAt: Date, id: string): string {
  return Buffer.from(JSON.stringify([openedAt.toISOString(), id])).toString(
    "base64url",
  );
}

/** What `encodeCursor` made, or null for anything else. */
export function decodeCursor(
  text: string,
): { openedAt: Date; id: string } | null {
  // Only what this made: padding or stray characters would read the same.
  const bytes = Buffer.from(text, "base64url");
  if (bytes.toString("base64url") !== text) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(bytes.toString("utf8"));
  } catch {
    return null;
  }
  if (!Array.isArray(parsed) || parsed.length !== 2) return null;
  const [moment, id] = parsed as unknown[];
  if (typeof moment !== "string" || typeof id !== "string") return null;
  const openedAt = new Date(moment);
  // Years 1000 to 9999, as every date of the API.
  const valid =
    !Number.isNaN(openedAt.getTime()) &&
    openedAt.toISOString() === moment &&
    FOUR_DIGIT_YEAR.test(moment) &&
    UUID.test(id);
  return valid ? { openedAt, id } : null;
}

/** What a list of orders is asked for. */
export interface OrderQuery {
  status?: StoredStatus;
  assetId?: string;
  planId?: string;
  cursor?: { openedAt: Date; id: string };
}

const queryText = (value: unknown) =>
  typeof value === "string" ? value : undefined;

/**
 * What the query asks for, or null when something asked cannot be what it must:
 * every value is text. What is not known is ignored.
 */
export function readOrderQuery(
  sent: Readonly<Record<string, unknown>>,
  { id }: Reading,
): OrderQuery | null {
  const query: OrderQuery = {};
  if (sent.status !== undefined) {
    const status = queryText(sent.status);
    if (status === undefined || !Object.hasOwn(STORED_STATUSES, status))
      return null;
    query.status = STORED_STATUSES[status as OrderStatus];
  }
  for (const field of ["assetId", "planId"] as const) {
    if (sent[field] === undefined) continue;
    const value = queryText(sent[field]);
    const identifier = value === undefined ? null : id(value);
    if (!identifier) return null;
    query[field] = identifier;
  }
  if (sent.cursor !== undefined) {
    const text = queryText(sent.cursor);
    const cursor = text === undefined ? null : decodeCursor(text);
    if (!cursor) return null;
    query.cursor = cursor;
  }
  return query;
}
