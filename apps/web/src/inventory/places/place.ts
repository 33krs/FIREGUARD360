// Places form a tree; the API answers it as a flat list, ordered by name.
import { placeEntries, type Place } from "@fireguard/shared";
import {
  changesOf,
  nameProblem,
  problems,
  type FormReading,
  type Typed,
} from "../form.ts";

export { placeEntries, placeTree, readPlaces } from "@fireguard/shared";
export type { Place, PlaceEntry, PlaceNode } from "@fireguard/shared";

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
