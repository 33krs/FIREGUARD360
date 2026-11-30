// Places form a tree; the API answers it as a flat list, ordered by name.
import { hasStrings, isRecord, listIn } from "../../api/answers.ts";
import {
  changesOf,
  nameProblem,
  problems,
  type FormReading,
  type Typed,
} from "../form.ts";

export interface Place {
  id: string;
  /** Null for a root. */
  parentId: string | null;
  name: string;
}

export interface PlaceNode extends Place {
  children: PlaceNode[];
}

/** A place with where it is, as in `Cuartel > Sala > Estante 3`. */
export interface PlaceEntry {
  id: string;
  path: string;
  /** Itself and every place it is inside of. */
  within: string[];
}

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

/** Where a place may go: anywhere but itself and what is inside it. */
export const parentChoices = (places: Place[], placeId?: string) =>
  placeEntries(places).filter(
    (entry) => !placeId || !entry.within.includes(placeId),
  );

export function readPlaceForm(typed: Typed, before?: Place): FormReading {
  const name = typed("name").trim();
  const parentId = typed("parentId") || null;
  const errors = problems({ name: nameProblem(name, "Escriba el nombre.") });
  return { errors, body: changesOf(before, { name, parentId }) };
}
