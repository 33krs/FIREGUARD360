// What happens to an asset: assigned to a person, returned, moved. What the
// API answers is checked before it is used, and what applies to an asset and
// how a movement is told are decided here, apart from the screens.
import { hasStrings, isRecord, listIn } from "../../api/answers.ts";
import { formatDay } from "../assets/asset.ts";
import { dayOf } from "../assets/asset-decommission.ts";

export type MovementKind = "assignment" | "return" | "transfer";

const KINDS: readonly MovementKind[] = ["assignment", "return", "transfer"];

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

const text = (value: unknown) => typeof value === "string";
const textOrNothing = (value: unknown) => value === null || text(value);

function isWhereabouts(value: unknown): value is Whereabouts {
  return (
    isRecord(value) &&
    textOrNothing(value.placeId) &&
    textOrNothing(value.containerId)
  );
}

const isWhereaboutsOrNothing = (value: unknown) =>
  value === null || isWhereabouts(value);

function isMovement(value: unknown): value is Movement {
  return (
    isRecord(value) &&
    hasStrings(value, "id", "assetId", "recordedAt") &&
    KINDS.includes(value.kind as MovementKind) &&
    textOrNothing(value.personId) &&
    isWhereaboutsOrNothing(value.from) &&
    isWhereaboutsOrNothing(value.to) &&
    textOrNothing(value.dueOn) &&
    textOrNothing(value.note)
  );
}

function isHolder(value: unknown): value is Holder {
  return (
    isRecord(value) &&
    hasStrings(value, "personId", "since") &&
    textOrNothing(value.dueOn)
  );
}

const isHolding = (value: unknown): value is Holding =>
  isRecord(value) &&
  hasStrings(value, "assetId", "code", "name", "since") &&
  textOrNothing(value.dueOn);

/** The movement a record answers with, whether it is new or a retry's. */
export const readMovement = (body: unknown) =>
  isRecord(body) && isMovement(body.movement) ? body.movement : undefined;

export function readHistory(body: unknown): MovementHistory | undefined {
  if (!isRecord(body)) return undefined;
  const { holder } = body;
  const movements = listIn(body, "movements", isMovement);
  if (movements === undefined || (holder !== null && !isHolder(holder)))
    return undefined;
  return { holder, movements };
}

export const readHoldings = (body: unknown) =>
  listIn(body, "holdings", isHolding);

/** What may be done to an asset now. */
export interface Available {
  assign: boolean;
  giveBack: boolean;
  transfer: boolean;
}

/**
 * What the API would accept, so that only that is offered: an operative asset
 * that is not a cart and that nobody holds is assigned; one that is held comes
 * back and does not move; one that is not retired and not held is moved.
 */
export function availableMovements({
  state,
  isCart,
  holder,
}: {
  state: string;
  isCart: boolean;
  holder: Holder | null;
}): Available {
  const held = holder !== null;
  return {
    assign: !held && state === "OPERATIVO" && !isCart,
    giveBack: held,
    transfer: !held && state !== "DE_BAJA",
  };
}

const two = (number: number) => String(number).padStart(2, "0");

/** A timestamp as the viewer's clock reads it: `05-12-2026 14:30`. */
export function formatMoment(moment: string): string {
  const date = new Date(moment);
  return `${formatDay(dayOf(date))} ${two(date.getHours())}:${two(date.getMinutes())}`;
}

/** Who holds the asset, since which day and until which, as a line. */
export function holderText(holder: Holder, person: string | undefined) {
  const since = formatDay(dayOf(new Date(holder.since)));
  const due = holder.dueOn ? ` Debe volver el ${formatDay(holder.dueOn)}.` : "";
  return `Asignado a ${person ?? "una persona"} desde el ${since}.${due}`;
}

const TITLES: Record<MovementKind, string> = {
  assignment: "Asignación",
  return: "Devolución",
  transfer: "Traslado",
};

/** The words that name what a movement involves. */
interface Names {
  /** A person, by identifier; what is not known is not made up. */
  person: (id: string | null) => string;
  where: (whereabouts: Whereabouts) => string;
}

/** What a movement of the history says: what kind it was and what it did. */
export function movementText(
  movement: Movement,
  { person, where }: Names,
): { title: string; detail: string } {
  const title = TITLES[movement.kind];
  const { from, to, dueOn } = movement;
  switch (movement.kind) {
    case "assignment":
      return {
        title,
        detail: `A ${person(movement.personId)}.${
          dueOn ? ` Devolución comprometida: ${formatDay(dueOn)}.` : ""
        }`,
      };
    case "return":
      return {
        title,
        detail: `De ${person(movement.personId)}.${
          to ? ` Queda en ${where(to)}.` : ""
        }`,
      };
    case "transfer":
      return {
        title,
        detail:
          from && to
            ? `De ${where(from)} a ${where(to)}.`
            : `A ${to ? where(to) : "otro lugar"}.`,
      };
  }
}
