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
