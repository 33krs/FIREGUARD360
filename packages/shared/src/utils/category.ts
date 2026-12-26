import type { Category } from "../types/category.ts";
import { hasStrings, listIn } from "./answers.ts";

/** The three fixed groups, in the order the list shows them. */
export const ASSET_GROUPS = {
  MaterialMayor: "Material Mayor",
  MaterialMenor: "Material Menor",
  EppEra: "EPP y ERA",
} as const;

const isCategory = (value: unknown): value is Category =>
  hasStrings(value, "id", "group", "name");

export const readCategories = (body: unknown) =>
  listIn(body, "categories", isCategory);

export const groupLabel = (group: string) =>
  Object.hasOwn(ASSET_GROUPS, group)
    ? ASSET_GROUPS[group as keyof typeof ASSET_GROUPS]
    : group;
