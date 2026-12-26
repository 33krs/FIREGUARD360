// What a movement is made of and when it is allowed: assigning an asset to a
// person, taking it back, and moving it. Pure, like the rest of the domain.

/** The kinds of movement, as the API names them. */
export const MOVEMENT_KINDS = {
  ASSIGNMENT: "assignment",
  RETURN: "return",
  TRANSFER: "transfer",
} as const;

export type MovementKind = (typeof MOVEMENT_KINDS)[keyof typeof MOVEMENT_KINDS];

/** The kinds as the database keeps them. */
export const STORED_KINDS = {
  assignment: "ASIGNACION",
  return: "DEVOLUCION",
  transfer: "TRASLADO",
} as const satisfies Record<MovementKind, string>;

export type StoredKind = (typeof STORED_KINDS)[MovementKind];

export const KIND_NAMES = {
  ASIGNACION: "assignment",
  DEVOLUCION: "return",
  TRASLADO: "transfer",
} as const satisfies Record<StoredKind, MovementKind>;

/** Where an asset is: in a place or inside a cart, the other is null. */
export interface Whereabouts {
  placeId: string | null;
  containerId: string | null;
}

interface RequestBase {
  /** The client's identifier, so that a retry is safe. */
  operationId: string;
  note: string | null;
}

export interface Assignment extends RequestBase {
  kind: "assignment";
  personId: string;
  /** `YYYY-MM-DD`: the day the asset is due back. */
  dueOn: string | null;
}

export interface Return extends RequestBase {
  kind: "return";
  /** Where it goes back to; null keeps it where it was kept. */
  to: Whereabouts | null;
}

export interface Transfer extends RequestBase {
  kind: "transfer";
  to: Whereabouts;
}

export type MovementRequest = Assignment | Return | Transfer;

const MAX_NOTE_LENGTH = 500;
/** Control characters, line and paragraph separators and lone surrogates. */
const FORBIDDEN = /[\p{Cc}\p{Zl}\p{Zp}\p{Cs}]/u;
/** A letter, number, punctuation mark or symbol. */
const GRAPHIC = /[\p{L}\p{N}\p{P}\p{S}]/u;
/** Drawn as nothing, even when it counts as a letter or a symbol. */
const IGNORABLE = /\p{Default_Ignorable_Code_Point}/u;
const DAY = /^([1-9]\d{3})-(\d{2})-(\d{2})$/;

/**
 * The note as stored, or null when it cannot be one. It has the limits of the
 * reason of a baja (inventario): composed (NFC) and trimmed, 1 to 500
 * characters of which at least one can be seen, and its line breaks stay.
 */
export function noteText(raw: string): string | null {
  const note = raw.normalize("NFC").trim();
  if (FORBIDDEN.test(note.replace(/\n/g, " "))) return null;
  const characters = Array.from(note);
  const visible = characters.some(
    (character) => GRAPHIC.test(character) && !IGNORABLE.test(character),
  );
  return visible && characters.length <= MAX_NOTE_LENGTH ? note : null;
}

/** A day that exists, from year 1000 to 9999, written `YYYY-MM-DD`. */
export function calendarDay(raw: string): string | null {
  const match = DAY.exec(raw);
  if (!match) return null;
  const [year, month, day] = match.slice(1).map(Number);
  // Day 0 of the following month is the last day of this one.
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return month >= 1 && month <= 12 && day >= 1 && day <= last ? raw : null;
}

/** What the application knows to read a request: its identifiers. */
interface Reading {
  /** The identifier as stored, or null when the value cannot be one. */
  id: (value: unknown) => string | null;
}

/** A value left out or null: the field is not there. */
const absent = (value: unknown) => value === undefined || value === null;

/** The text of an optional field: null when left out, undefined when invalid. */
function optional<Value>(
  value: unknown,
  read: (value: unknown) => Value | null,
): Value | null | undefined {
  if (absent(value)) return null;
  return read(value) ?? undefined;
}

/**
 * The day an asset is due back, if it is a day that exists. Whether it is
 * behind us depends on a movement being new, so it is decided apart: see
 * `isPastDue`.
 */
const dueDay = (value: unknown) =>
  typeof value === "string" ? calendarDay(value) : null;

const noteOf = (value: unknown) =>
  typeof value === "string" ? noteText(value) : null;

/**
 * Where the request says to go: one place or one cart. Null when it names none,
 * undefined when it cannot be read or names both.
 */
function destination(
  sent: Readonly<Record<string, unknown>>,
  { id }: Reading,
): Whereabouts | null | undefined {
  const placeId = optional(sent.placeId, id);
  const containerId = optional(sent.containerId, id);
  if (placeId === undefined || containerId === undefined) return undefined;
  if (placeId !== null && containerId !== null) return undefined;
  return placeId === null && containerId === null
    ? null
    : { placeId, containerId };
}

/**
 * What a request asks for, or null when it cannot be read. Each kind uses its
 * own fields and refuses the others: an assignment names a person and keeps the
 * asset where it is, a return names a place or a cart or neither, and a
 * transfer names exactly one. Anything else that was sent is ignored.
 */
export function readMovement(
  sent: Readonly<Record<string, unknown>>,
  reading: Reading,
): MovementRequest | null {
  const operationId = reading.id(sent.operationId);
  const note = optional(sent.note, noteOf);
  if (operationId === null || note === undefined) return null;
  const { id } = reading;
  const place = destination(sent, reading);
  const personId = optional(sent.personId, id);
  const dueOn = optional(sent.dueOn, dueDay);
  if (place === undefined || personId === undefined || dueOn === undefined)
    return null;
  // A value that was sent for what the kind does not use cannot be read.
  const unused = (...used: (unknown | null)[]) =>
    used.some((value) => value !== null);
  switch (sent.kind) {
    case MOVEMENT_KINDS.ASSIGNMENT:
      return personId !== null && place === null
        ? { kind: "assignment", operationId, personId, dueOn, note }
        : null;
    case MOVEMENT_KINDS.RETURN:
      return unused(personId, dueOn)
        ? null
        : { kind: "return", operationId, to: place, note };
    case MOVEMENT_KINDS.TRANSFER:
      return place === null || unused(personId, dueOn)
        ? null
        : { kind: "transfer", operationId, to: place, note };
    default:
      return null;
  }
}

/**
 * Whether the request is an assignment due before `today` (`YYYY-MM-DD`, as the
 * server counts it), which a new movement is not recorded with. A retry of one
 * recorded earlier is answered whatever day it is, so this is asked only once
 * the operation is known to be new.
 */
export function isPastDue(request: MovementRequest, today: string): boolean {
  return (
    request.kind === MOVEMENT_KINDS.ASSIGNMENT &&
    request.dueOn !== null &&
    request.dueOn < today
  );
}

/** What a movement needs to know of an asset to decide whether it applies. */
export interface HeldAsset extends Whereabouts {
  state: "OPERATIVO" | "EN_MANTENCION" | "DE_BAJA";
  /** A cart holds other assets. */
  isCart: boolean;
  /** Someone holds it now. */
  assigned: boolean;
}

export const REFUSALS = {
  NOT_OPERATIVE: "Only an operative asset can be assigned",
  CART: "A cart cannot be assigned",
  ASSIGNED: "The asset is already assigned",
  INACTIVE: "An inactive person cannot receive material",
  NOT_ASSIGNED: "The asset is not assigned",
  RETIRED: "A decommissioned asset cannot be transferred",
  HELD: "An assigned asset cannot be transferred until it is returned",
  THERE: "The asset is already there",
  /** For one done without signal: the phone had not seen the last movement. */
  MOVED: "The asset has moved since",
} as const;

/**
 * Why the asset cannot be assigned to the person, or null when it can: it must
 * be operative, not a cart, and held by no one, and the person must be active.
 */
export function assignmentRefusal(
  asset: HeldAsset,
  person: { active: boolean },
): string | null {
  if (asset.state !== "OPERATIVO") return REFUSALS.NOT_OPERATIVE;
  if (asset.isCart) return REFUSALS.CART;
  if (asset.assigned) return REFUSALS.ASSIGNED;
  return person.active ? null : REFUSALS.INACTIVE;
}

/** Why the asset cannot be returned, or null when it can: it must be held. */
export function returnRefusal(asset: HeldAsset): string | null {
  return asset.assigned ? null : REFUSALS.NOT_ASSIGNED;
}

/**
 * Why the asset cannot go to `to`, or null when it can. A retired asset is
 * left alone, and an assigned one stays where it is until it comes back; one
 * in maintenance can still be moved.
 */
export function transferRefusal(
  asset: HeldAsset,
  to: Whereabouts,
): string | null {
  if (asset.state === "DE_BAJA") return REFUSALS.RETIRED;
  if (asset.assigned) return REFUSALS.HELD;
  return asset.placeId === to.placeId && asset.containerId === to.containerId
    ? REFUSALS.THERE
    : null;
}

/** A movement as the database holds it, as far as a retry compares it. */
export interface StoredMovement {
  kind: StoredKind;
  assetId: string;
  personId: string | null;
  fromPlaceId: string | null;
  fromContainerId: string | null;
  toPlaceId: string | null;
  toContainerId: string | null;
  /** `YYYY-MM-DD`. */
  dueOn: string | null;
  note: string | null;
}

/**
 * Whether a retry asks for what was recorded under its identifier: the same
 * kind, on the same asset, with the same person, destination, day and note. A
 * return that named nothing went back to where it was kept, so asking for that
 * again, or for that place by name, is the same request.
 */
export function isSameRequest(
  stored: StoredMovement,
  request: MovementRequest,
  assetId: string,
): boolean {
  if (
    stored.kind !== STORED_KINDS[request.kind] ||
    stored.assetId !== assetId ||
    stored.note !== request.note
  )
    return false;
  if (request.kind === "assignment")
    return (
      stored.personId === request.personId && stored.dueOn === request.dueOn
    );
  const to = request.to ?? {
    placeId: stored.fromPlaceId,
    containerId: stored.fromContainerId,
  };
  return (
    stored.toPlaceId === to.placeId && stored.toContainerId === to.containerId
  );
}
