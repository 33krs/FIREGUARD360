// What a checklist is made of and how an inspection is read against it: the
// items in order, some critical, each answered as met, not met or not
// applicable, and a note that a failure cannot do without. Pure, like the rest
// of the domain.
import {
  decodeCursor,
  MAX_REASON_LENGTH,
  reasonText,
  visibleText,
} from "./order";
import type { Reading } from "./plan";

/** How many items a checklist holds. */
export const MAX_ITEMS = 50;
const MAX_ITEM_LENGTH = 200;
const MAX_NOTE_LENGTH = 500;

// A type, not an interface: it is stored as JSON, which an interface is not
// assignable to.
/** One item of a checklist, as it is kept and as an inspection copies it. */
export type ChecklistItem = {
  text: string;
  /** Not meeting it opens a corrective order. */
  critical: boolean;
};

/** The answers to an item, as the API names them and as they are kept. */
export const ANSWERS = ["CUMPLE", "NO_CUMPLE", "NO_APLICA"] as const;
export type Answer = (typeof ANSWERS)[number];

/** One item as it was inspected: the copy of that day and what was found. */
export type ItemResult = ChecklistItem & {
  answer: Answer;
  /** Always there when it was not met. */
  note: string | null;
};

/** How an inspection ends: failed when a critical item was not met. */
export type Outcome = "APROBADA" | "REPROBADA";

/** A value left out or null: the field is not there. */
const absent = (value: unknown) => value === undefined || value === null;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * The items sent as a checklist, in order, or null when something is missing or
 * cannot be it: a list of 1 to 50 items, each a text of 1 to 200 characters and
 * whether it is critical (not, when left out).
 */
export function readChecklist(
  sent: Readonly<Record<string, unknown>>,
): ChecklistItem[] | null {
  const { items } = sent;
  if (!Array.isArray(items) || items.length < 1 || items.length > MAX_ITEMS)
    return null;
  const read: ChecklistItem[] = [];
  for (const entry of items as unknown[]) {
    if (!isRecord(entry)) return null;
    const text =
      typeof entry.text === "string"
        ? visibleText(entry.text, MAX_ITEM_LENGTH)
        : null;
    const critical = absent(entry.critical) ? false : entry.critical;
    if (text === null || typeof critical !== "boolean") return null;
    read.push({ text, critical });
  }
  return read;
}

/** What an inspection says: of which asset, against which version, and found. */
export interface InspectionRequest {
  /** The client's, so that a retry makes one inspection. */
  operationId: string;
  assetId: string;
  /** The version of the checklist the inspector was looking at. */
  version: number;
  /** One for each item, in the order of the checklist. */
  answers: { answer: Answer; note: string | null }[];
}

/** The texts of the items the inspector was shown, or null when not said. */
export function readShownItems(sent: unknown): string[] | null {
  return Array.isArray(sent) &&
    sent.length >= 1 &&
    sent.length <= MAX_ITEMS &&
    sent.every((text) => typeof text === "string")
    ? (sent as string[])
    : null;
}

/** Whether those are the items of the checklist, in its order. */
export const areItems = (
  items: readonly { text: string }[],
  shown: readonly string[],
) =>
  items.length === shown.length &&
  items.every(({ text }, index) => text === shown[index]);

/**
 * The inspection sent, or null when something is missing or cannot be it. A
 * note is optional, except for an item that was not met.
 */
export function readInspection(
  sent: Readonly<Record<string, unknown>>,
  { id }: Reading,
): InspectionRequest | null {
  const operationId = id(sent.operationId);
  const assetId = id(sent.assetId);
  const { version, results } = sent;
  if (
    !operationId ||
    !assetId ||
    typeof version !== "number" ||
    !Number.isSafeInteger(version) ||
    version < 1 ||
    !Array.isArray(results) ||
    results.length < 1 ||
    results.length > MAX_ITEMS
  )
    return null;
  const answers: InspectionRequest["answers"] = [];
  for (const entry of results as unknown[]) {
    if (!isRecord(entry)) return null;
    const { answer } = entry;
    if (
      typeof answer !== "string" ||
      !(ANSWERS as readonly string[]).includes(answer)
    )
      return null;
    // A note that is there must be a text; one that is not there is null.
    const note = absent(entry.note)
      ? null
      : typeof entry.note === "string"
        ? (visibleText(entry.note, MAX_NOTE_LENGTH) ?? undefined)
        : undefined;
    if (note === undefined || (answer === "NO_CUMPLE" && note === null))
      return null;
    answers.push({ answer: answer as Answer, note });
  }
  return { operationId, assetId, version, answers };
}

/** What an inspection found, from the checklist of that day and the answers. */
export interface Assessment {
  results: ItemResult[];
  outcome: Outcome;
  /** The texts of the critical items that were not met, in order. */
  failures: string[];
}

/**
 * Put the answers against the items. Null when they are not one for each item:
 * the inspector looked at another checklist than the one there is.
 */
export function assess(
  items: readonly ChecklistItem[],
  answers: InspectionRequest["answers"],
): Assessment | null {
  if (items.length !== answers.length) return null;
  const results = items.map((item, index): ItemResult => ({
    ...item,
    ...answers[index],
  }));
  const failures = results
    .filter(({ critical, answer }) => critical && answer === "NO_CUMPLE")
    .map(({ text }) => text);
  return {
    results,
    outcome: failures.length === 0 ? "APROBADA" : "REPROBADA",
    failures,
  };
}

const PREFIX = "Inspección reprobada. Ítems críticos que no cumplen: ";

/**
 * Why the corrective order is opened: the items that failed, cut where the
 * reason of an order ends. Always a reason an order accepts.
 */
export function failureReason(failures: readonly string[]): string {
  const full = `${PREFIX}${failures.join("; ")}`;
  const characters = Array.from(full);
  const reason =
    characters.length <= MAX_REASON_LENGTH
      ? full
      : `${characters.slice(0, MAX_REASON_LENGTH - 1).join("")}…`;
  return reasonText(reason) ?? PREFIX.trimEnd().slice(0, -1);
}

/**
 * The items a checklist keeps, as read back from the database. It wrote them
 * itself, and a check there says it is a list; this reads what is in each.
 */
export function storedItems(value: unknown): ChecklistItem[] {
  if (!Array.isArray(value)) return [];
  return (value as unknown[]).flatMap((entry) =>
    isRecord(entry) && typeof entry.text === "string"
      ? [{ text: entry.text, critical: entry.critical === true }]
      : [],
  );
}

/** The results an inspection keeps, as read back from the database. */
export function storedResults(value: unknown): ItemResult[] {
  if (!Array.isArray(value)) return [];
  return (value as unknown[]).flatMap((entry) =>
    isRecord(entry) &&
    typeof entry.text === "string" &&
    (ANSWERS as readonly unknown[]).includes(entry.answer)
      ? [
          {
            text: entry.text,
            critical: entry.critical === true,
            answer: entry.answer as Answer,
            note: typeof entry.note === "string" ? entry.note : null,
          },
        ]
      : [],
  );
}

/** What a list of inspections is asked for. */
export interface InspectionQuery {
  assetId?: string;
  cursor?: { at: Date; id: string };
}

const queryText = (value: unknown) =>
  typeof value === "string" ? value : undefined;

/**
 * What the query asks for, or null when something asked cannot be what it must:
 * every value is text. What is not known is ignored.
 */
export function readInspectionQuery(
  sent: Readonly<Record<string, unknown>>,
  { id }: Reading,
): InspectionQuery | null {
  const query: InspectionQuery = {};
  if (sent.assetId !== undefined) {
    const text = queryText(sent.assetId);
    const assetId = text === undefined ? null : id(text);
    if (!assetId) return null;
    query.assetId = assetId;
  }
  if (sent.cursor !== undefined) {
    const text = queryText(sent.cursor);
    const cursor = text === undefined ? null : decodeCursor(text);
    if (!cursor) return null;
    query.cursor = { at: cursor.openedAt, id: cursor.id };
  }
  return query;
}
