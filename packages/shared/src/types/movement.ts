// What happens to an asset: assigned to a person, returned, moved.
export type MovementKind = "assignment" | "return" | "transfer";

/** Where an asset is: in a place or inside a cart, the other is null. */
export interface Whereabouts {
  placeId: string | null;
  containerId: string | null;
}

/** A movement as the API answers it; never who recorded it. */
export interface Movement {
  id: string;
  kind: MovementKind;
  assetId: string;
  /** Who held the asset: the person of an assignment, and of its return. */
  personId: string | null;
  /** An assignment leaves the asset where it is, so it has neither. */
  from: Whereabouts | null;
  to: Whereabouts | null;
  /** A calendar day, `YYYY-MM-DD`. */
  dueOn: string | null;
  note: string | null;
  /** When the server recorded it, as a timestamp. */
  recordedAt: string;
}

/** Who holds an asset now, since when and the day it is due back. */
export interface Holder {
  personId: string;
  since: string;
  dueOn: string | null;
}

/** Who holds an asset, and everything that happened to it, newest first. */
export interface MovementHistory {
  holder: Holder | null;
  movements: Movement[];
}

/** What a person holds: the asset, since when and the day it is due back. */
export interface Holding {
  assetId: string;
  code: string;
  name: string;
  since: string;
  dueOn: string | null;
}

/** What may be done to an asset now. */
export interface Available {
  assign: boolean;
  giveBack: boolean;
  transfer: boolean;
}

/** The words that name what a movement involves. */
export interface MovementNames {
  /** A person, by identifier; what is not known is not made up. */
  person: (id: string | null) => string;
  where: (whereabouts: Whereabouts) => string;
}
