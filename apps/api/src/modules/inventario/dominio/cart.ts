// What makes an asset a cart, which is the one kind that holds others. The
// database holds the same rules. Pure, like the rest of the domain.

/** The group of the assets that can hold others, which are the carts. */
const CART_GROUP = "MaterialMayor";

/** Whether an asset of a category of that group is a cart. */
export const isCartGroup = (group: string | undefined): boolean =>
  group === CART_GROUP;

/** Material Mayor is not put inside a cart. */
export const isContainable = (group: string | undefined): boolean =>
  !isCartGroup(group);

/**
 * Whether the asset can hold others: of Material Mayor, not retired, and in a
 * place, so never inside another. Whether it was deleted is for who looks it up.
 */
export const canHold = (asset: {
  group: string | undefined;
  state: string;
  containerId: string | null;
}): boolean =>
  isCartGroup(asset.group) &&
  asset.state !== "DE_BAJA" &&
  asset.containerId === null;
