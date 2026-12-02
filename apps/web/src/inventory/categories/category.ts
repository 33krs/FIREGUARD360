import { hasStrings, listIn } from "../../api/answers.ts";
import {
  changesOf,
  nameProblem,
  problems,
  type FormReading,
  type Typed,
} from "../form.ts";

/** The three fixed groups, in the order the list shows them. */
export const ASSET_GROUPS = {
  MaterialMayor: "Material Mayor",
  MaterialMenor: "Material Menor",
  EppEra: "EPP y ERA",
} as const;

export interface Category {
  id: string;
  group: string;
  name: string;
}

const isCategory = (value: unknown): value is Category =>
  hasStrings(value, "id", "group", "name");

export const readCategories = (body: unknown) =>
  listIn(body, "categories", isCategory);

/** What may hold others, as a cart does: only what is Material Mayor. */
const CART_GROUP = "MaterialMayor";

export const holdsOthers = (category: Category | undefined) =>
  category?.group === CART_GROUP;

/** The categories whose assets may be chosen as the cart of another. */
export const cartCategoryIds = (categories: Category[]) =>
  categories.filter(holdsOthers).map(({ id }) => id);

export const groupLabel = (group: string) =>
  Object.hasOwn(ASSET_GROUPS, group)
    ? ASSET_GROUPS[group as keyof typeof ASSET_GROUPS]
    : group;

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
