// What the API answers about movements is checked before it is used, and what
// applies to an asset and how a movement is told are decided here.
import type {
  Available,
  Holder,
  Holding,
  Movement,
  MovementHistory,
  MovementKind,
  MovementNames,
  Whereabouts,
} from "../types/movement.ts";
import { hasStrings, isRecord, listIn } from "./answers.ts";
import { formatDay } from "./asset.ts";
import { dayOf } from "./day.ts";

const KINDS: readonly MovementKind[] = ["assignment", "return", "transfer"];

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

/** What a movement of the history says: what kind it was and what it did. */
export function movementText(
  movement: Movement,
  { person, where }: MovementNames,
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
