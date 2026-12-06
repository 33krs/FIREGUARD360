// The checklist of a category: the items an inspection goes through, in order,
// some of them critical. What the API answers is checked before it is used, and
// what the form sends is decided here, apart from the screens.
import { hasStrings, isRecord } from "../api/answers.ts";
import { textOf, textProblem } from "../inventory/assets/asset-decommission.ts";
import { problems, type FormReading } from "../inventory/form.ts";

/** How many items a checklist holds, and how long one may be, as in the API. */
export const MAX_ITEMS = 50;
export const MAX_ITEM_LENGTH = 200;

/** One item: what to look at, and whether not meeting it opens an order. */
export interface ChecklistItem {
  text: string;
  critical: boolean;
}

/** A checklist as the API answers it. */
export interface Checklist {
  categoryId: string;
  /** Starts at 1 and grows by one each time the checklist is replaced. */
  version: number;
  items: ChecklistItem[];
  updatedAt: string;
}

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

/**
 * Read and check the items of a checklist as the form holds them. The API's
 * rules are repeated here because its refusal does not say which item was
 * wrong. The errors are by the name of the item's field, `text-<index>`, and
 * `items` for the whole.
 */
export function readChecklistForm(
  items: readonly ChecklistItem[],
): FormReading {
  const texts = items.map(({ text }) => textOf(text));
  const found: Record<string, string | undefined> = {
    items:
      items.length === 0
        ? "Agregue al menos un ítem."
        : items.length > MAX_ITEMS
          ? `Una pauta tiene hasta ${MAX_ITEMS} ítems.`
          : undefined,
  };
  texts.forEach((text, index) => {
    found[`text-${index}`] = text
      ? textProblem(text, "Escriba un ítem que se pueda leer.", MAX_ITEM_LENGTH)
      : "Escriba el ítem.";
  });
  return {
    errors: problems(found),
    body: {
      items: items.map(({ critical }, index) => ({
        text: texts[index],
        critical,
      })),
    },
  };
}
