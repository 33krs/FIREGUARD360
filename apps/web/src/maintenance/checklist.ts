// The checklist of a category: the items an inspection goes through, in order,
// some of them critical. What the API answers is checked before it is used, and
// what the form sends is decided here, apart from the screens.
import {
  MAX_ITEMS,
  readChecklistOf,
  type Checklist,
  type ChecklistItem,
} from "@fireguard/shared";
import { textOf, textProblem } from "../inventory/assets/asset-decommission.ts";
import { problems, type FormReading } from "../inventory/form.ts";

export { MAX_ITEMS, readChecklistOf, type Checklist, type ChecklistItem };

/** How long one item may be, as in the API. */
export const MAX_ITEM_LENGTH = 200;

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
