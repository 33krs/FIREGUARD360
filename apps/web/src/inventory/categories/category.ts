import { ASSET_GROUPS, type Category } from "@fireguard/shared";
import {
  changesOf,
  nameProblem,
  problems,
  type FormReading,
  type Typed,
} from "../form.ts";

export { ASSET_GROUPS, groupLabel, readCategories } from "@fireguard/shared";
export type { Category };

/** What may hold others, as a cart does: only what is Material Mayor. */
const CART_GROUP = "MaterialMayor";

export const holdsOthers = (category: Category | undefined) =>
  category?.group === CART_GROUP;

/** The categories whose assets may be chosen as the cart of another. */
export const cartCategoryIds = (categories: Category[]) =>
  categories.filter(holdsOthers).map(({ id }) => id);

export const categoriesByGroup = (categories: Category[]) =>
  Object.entries(ASSET_GROUPS).map(([group, label]) => ({
    group,
    label,
    categories: categories.filter((category) => category.group === group),
  }));

export function readCategoryForm(typed: Typed, before?: Category): FormReading {
  const group = typed("group");
  const name = typed("name").trim();
  const errors = problems({
    group: Object.hasOwn(ASSET_GROUPS, group) ? undefined : "Elija un grupo.",
    name: nameProblem(name, "Escriba el nombre."),
  });
  return { errors, body: changesOf(before, { group, name }) };
}
