import type { Checklist, ChecklistItem } from "../types/checklist.ts";
import { hasStrings, isRecord } from "./answers.ts";

/** How many items a checklist holds, as in the API. */
export const MAX_ITEMS = 50;

const isItem = (value: unknown): value is ChecklistItem =>
  isRecord(value) &&
  typeof value.text === "string" &&
  typeof value.critical === "boolean";

const isChecklist = (value: unknown): value is Checklist =>
  isRecord(value) &&
  hasStrings(value, "categoryId", "updatedAt") &&
  typeof value.version === "number" &&
  Number.isSafeInteger(value.version) &&
  value.version >= 1 &&
  Array.isArray(value.items) &&
  value.items.length >= 1 &&
  value.items.length <= MAX_ITEMS &&
  value.items.every(isItem);

/**
 * The checklist an answer holds: none, for a category that has not got one,
 * which is an answer too. Anything that is neither is not understood.
 */
export function readChecklistOf(body: unknown): Checklist | null | undefined {
  if (!isRecord(body) || !("checklist" in body)) return undefined;
  const { checklist } = body;
  if (checklist === null) return null;
  return isChecklist(checklist) ? checklist : undefined;
}
