import { displayName, displayNameKey } from "../../../common/display-name";

/** A place's name follows the rule shared by the whole inventory. */
export const placeName = displayName;
export const placeNameKey = displayNameKey;

/**
 * Whether `placeId` is `ancestorId` or lies anywhere below it, following each
 * place's parent upwards. Moving a place under one that is within it would
 * close a cycle.
 */
export function isWithin(
  parents: ReadonlyMap<string, string | null>,
  placeId: string,
  ancestorId: string,
): boolean {
  const seen = new Set<string>();
  let current: string | null | undefined = placeId;
  while (current && !seen.has(current)) {
    if (current === ancestorId) return true;
    seen.add(current);
    current = parents.get(current);
  }
  return false;
}
