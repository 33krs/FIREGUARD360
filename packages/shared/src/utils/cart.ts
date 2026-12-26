import type { Category } from "../types/category.ts";

/** What may hold others, as a cart does: only what is Material Mayor. */
const CART_GROUP = "MaterialMayor";

export const holdsOthers = (category: Category | undefined) =>
  category?.group === CART_GROUP;

/** The categories whose assets may be chosen as the cart of another. */
export const cartCategoryIds = (categories: Category[]) =>
  categories.filter(holdsOthers).map(({ id }) => id);
