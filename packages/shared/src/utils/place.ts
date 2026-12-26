// Places form a tree; the API answers it as a flat list, ordered by name.
import type { Place, PlaceEntry, PlaceNode } from "../types/place.ts";
import { hasStrings, isRecord, listIn } from "./answers.ts";

const isPlace = (value: unknown): value is Place =>
  isRecord(value) &&
  hasStrings(value, "id", "name") &&
  (value.parentId === null || typeof value.parentId === "string");

export const readPlaces = (body: unknown) => listIn(body, "places", isPlace);

/** Keeps the order of the list among the places that share a parent. */
export function placeTree(places: Place[]): PlaceNode[] {
  const nodes = new Map<string, PlaceNode>(
    places.map((place) => [place.id, { ...place, children: [] }]),
  );
  const roots: PlaceNode[] = [];
  for (const node of nodes.values()) {
    const parent = node.parentId ? nodes.get(node.parentId) : undefined;
    (parent ? parent.children : roots).push(node);
  }
  return roots;
}

/** Every place, each followed by what is inside it. */
export function placeEntries(places: Place[]): PlaceEntry[] {
  const entries: PlaceEntry[] = [];
  const add = (node: PlaceNode, outer?: PlaceEntry) => {
    const entry = {
      id: node.id,
      path: outer ? `${outer.path} > ${node.name}` : node.name,
      within: [...(outer?.within ?? []), node.id],
    };
    entries.push(entry);
    for (const child of node.children) add(child, entry);
  };
  for (const root of placeTree(places)) add(root);
  return entries;
}
