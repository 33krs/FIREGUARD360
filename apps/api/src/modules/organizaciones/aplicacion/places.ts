import type { PrismaClient } from "../../../generated/prisma/client";
import { recordAudit } from "../../auditoria";
import {
  inOrganization,
  WAIT_LIMITS,
  type OrganizationTransaction,
} from "../../../common/organization-scope";
import { isWithin, placeName, placeNameKey } from "../dominio/place";
import { assertStillManagesInventory } from "./inventory-manager";
import { lockOrganization } from "./organization-lock";

/** The text cannot be a name; see `common/display-name`. */
export class InvalidPlaceName extends Error {}

/** The organization has no place with that identifier. */
export class PlaceNotFound extends Error {}

/** The organization has no place with the identifier given as the parent. */
export class ParentPlaceNotFound extends Error {}

/** Another place under the same parent has that name, ignoring case. */
export class PlaceNameTaken extends Error {
  constructor() {
    super("A place with that name already exists there");
  }
}

/** The move would put a place inside itself. */
export class PlaceCycle extends Error {
  constructor() {
    super("A place cannot be moved inside itself");
  }
}

// Read committed: each check made after the lock must see what the previous
// holder committed. An import holds the lock for several seconds, so waiting
// for it must not run into Prisma's default limits.
const options = { isolationLevel: "ReadCommitted" as const, ...WAIT_LIMITS };

const SELECT = { id: true, parentId: true, name: true } as const;

type Places = Pick<OrganizationTransaction, "place">;

function validName(raw: string): string {
  const name = placeName(raw);
  if (name === null) throw new InvalidPlaceName();
  return name;
}

/** Refuse an identifier that names no place of the organization. */
export async function assertPlaceExists(
  tx: Places,
  organizationId: string,
  placeId: string,
): Promise<void> {
  const place = await tx.place.findFirst({
    where: { id: placeId, organizationId },
    select: { id: true },
  });
  if (!place) throw new PlaceNotFound();
}

/** Call with the organization locked, so no one takes the name meanwhile. */
async function assertNameFree(
  tx: Places,
  parentId: string | null,
  nameKey: string,
  placeId?: string,
): Promise<void> {
  const sibling = await tx.place.findFirst({
    where: { parentId, nameKey, ...(placeId && { id: { not: placeId } }) },
    select: { id: true },
  });
  if (sibling) throw new PlaceNameTaken();
}

export function listPlaces(db: PrismaClient, organizationId: string) {
  return inOrganization(
    db,
    organizationId,
    (tx) =>
      tx.place.findMany({
        select: SELECT,
        orderBy: [{ nameKey: "asc" }, { id: "asc" }],
      }),
    WAIT_LIMITS,
  );
}

/**
 * The whole tree as another module resolves a path in it, inside its own
 * transaction.
 */
export function readPlaceTree(tx: Places) {
  return tx.place.findMany({
    select: { id: true, parentId: true, nameKey: true },
  });
}

interface PlaceChange {
  organizationId: string;
  /** Who changes it, taken from their authenticated session. */
  actorAccountId: string;
}

interface PlaceCreation extends PlaceChange {
  /** Null for a root. */
  parentId: string | null;
  name: string;
}

/** The caller must authorize first; it is checked again once locked. */
export async function createPlace(db: PrismaClient, input: PlaceCreation) {
  const { organizationId, actorAccountId, parentId } = input;
  const name = validName(input.name);
  const nameKey = placeNameKey(name);
  return inOrganization(
    db,
    organizationId,
    async (tx) => {
      await lockOrganization(tx, organizationId);
      await assertStillManagesInventory(tx, organizationId, actorAccountId);
      if (parentId !== null) {
        const parent = await tx.place.findFirst({
          where: { id: parentId, organizationId },
          select: { id: true },
        });
        if (!parent) throw new ParentPlaceNotFound();
      }
      await assertNameFree(tx, parentId, nameKey);
      const place = await tx.place.create({
        data: { organizationId, parentId, name, nameKey },
        select: SELECT,
      });
      await recordAudit(tx, {
        organizationId,
        actorAccountId,
        action: "place.created",
        entityId: place.id,
        after: { name, parentId },
      });
      return place;
    },
    options,
  );
}

/**
 * Refuse a parent that is not in the organization, or that is the place or one
 * below it. Call with the organization locked: otherwise two moves that are
 * each harmless could close a cycle together.
 */
async function assertCanHold(
  tx: Places,
  parentId: string,
  placeId: string,
): Promise<void> {
  const places = await tx.place.findMany({
    select: { id: true, parentId: true },
  });
  const parents = new Map(places.map((place) => [place.id, place.parentId]));
  if (!parents.has(parentId)) throw new ParentPlaceNotFound();
  if (isWithin(parents, parentId, placeId)) throw new PlaceCycle();
}

interface PlaceUpdate extends PlaceChange {
  placeId: string;
  /** Left out to stay where it is; null to become a root. */
  parentId?: string | null;
  /** Left out to keep the current one. */
  name?: string;
}

/**
 * Rename a place, move it, or both. What it already has changes nothing. The
 * caller must authorize first; it is checked again once locked.
 */
export async function updatePlace(db: PrismaClient, input: PlaceUpdate) {
  const { organizationId, actorAccountId, placeId } = input;
  const renamed = input.name === undefined ? undefined : validName(input.name);
  return inOrganization(
    db,
    organizationId,
    async (tx) => {
      await lockOrganization(tx, organizationId);
      await assertStillManagesInventory(tx, organizationId, actorAccountId);
      const current = await tx.place.findFirst({
        where: { id: placeId, organizationId },
        select: SELECT,
      });
      if (!current) throw new PlaceNotFound();
      const name = renamed ?? current.name;
      const parentId =
        input.parentId === undefined ? current.parentId : input.parentId;
      if (name === current.name && parentId === current.parentId)
        return current;
      if (parentId !== null && parentId !== current.parentId)
        await assertCanHold(tx, parentId, placeId);
      const nameKey = placeNameKey(name);
      await assertNameFree(tx, parentId, nameKey, placeId);
      const place = await tx.place.update({
        where: { id: placeId },
        data: { parentId, name, nameKey },
        select: SELECT,
      });
      await recordAudit(tx, {
        organizationId,
        actorAccountId,
        action: "place.updated",
        entityId: placeId,
        before: { name: current.name, parentId: current.parentId },
        after: { name, parentId },
      });
      return place;
    },
    options,
  );
}
