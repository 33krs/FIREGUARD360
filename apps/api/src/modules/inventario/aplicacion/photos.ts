import { randomUUID } from "node:crypto";
import type { PrismaClient } from "../../../generated/prisma/client";
import { recordAudit } from "../../auditoria";
import {
  assertStillManagesInventory,
  lockOrganization,
} from "../../organizaciones";
import {
  inOrganization,
  WAIT_LIMITS,
  type OrganizationTransaction,
} from "../../../common/organization-scope";
import { freeSlot, MAX_PHOTOS_PER_ASSET, photoKey } from "../dominio/photo";
import { findAsset, findEditableAsset } from "./assets";
import type { ImageCleaner, PhotoStorage } from "./photo-ports";

/** The asset has no photo with that identifier. */
export class PhotoNotFound extends Error {}

export class PhotoLimitReached extends Error {
  constructor() {
    super(`An asset can have at most ${MAX_PHOTOS_PER_ASSET} photos`);
  }
}

/** Told of a stored object that no row names, or that may be there unnamed. */
type Orphaned = (key: string, error: unknown) => void;

// As the assets' changes: each check made after the lock sees what was committed.
const options = { isolationLevel: "ReadCommitted" as const, ...WAIT_LIMITS };

const SELECT = { id: true, slot: true, main: true } as const;

/** The photos of an asset, oldest first. */
function photosOf(
  tx: Pick<OrganizationTransaction, "assetPhoto">,
  assetId: string,
) {
  return tx.assetPhoto.findMany({
    where: { assetId },
    select: SELECT,
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });
}

/** The slot a new photo would take. */
function roomFor(photos: readonly { slot: number }[]): number {
  const slot = freeSlot(photos.map((photo) => photo.slot));
  if (slot === undefined) throw new PhotoLimitReached();
  return slot;
}

/** A photo as the API answers it, with an address that works for a few minutes. */
async function view(
  storage: PhotoStorage,
  organizationId: string,
  assetId: string,
  { id, main }: { id: string; main: boolean },
) {
  const key = photoKey(organizationId, assetId, id);
  return { id, main, url: await storage.presignedUrl(key) };
}

/**
 * Hold the organization, check again who asks and that the asset can still be
 * changed, and run the change. No call to the storage belongs inside.
 */
function changingPhotos<Result>(
  db: PrismaClient,
  { organizationId, actorAccountId, assetId }: PhotoChange,
  change: (tx: OrganizationTransaction) => Promise<Result>,
): Promise<Result> {
  return inOrganization(
    db,
    organizationId,
    async (tx) => {
      await lockOrganization(tx, organizationId);
      await assertStillManagesInventory(tx, organizationId, actorAccountId);
      await findEditableAsset(tx, organizationId, assetId);
      return change(tx);
    },
    options,
  );
}

/**
 * The photos of an asset, oldest first. An asset that was retired still shows
 * them. The caller must authorize first.
 */
export async function listPhotos(
  db: PrismaClient,
  storage: PhotoStorage,
  organizationId: string,
  assetId: string,
) {
  const photos = await inOrganization(
    db,
    organizationId,
    async (tx) => {
      await findAsset(tx, organizationId, assetId);
      return photosOf(tx, assetId);
    },
    WAIT_LIMITS,
  );
  return Promise.all(
    photos.map((photo) => view(storage, organizationId, assetId, photo)),
  );
}

interface PhotoChange {
  organizationId: string;
  actorAccountId: string;
  assetId: string;
}

interface PhotoAddition extends PhotoChange {
  /** The file as sent. It is cleaned, and never kept. */
  file: Buffer;
}

/**
 * Add a photo; the first one of an asset is its main one. The object is written
 * first and the row after it, under the lock, so the lock never waits for the
 * storage; a row that is not written takes its object with it. The caller must
 * authorize first; it is checked again once locked.
 */
export async function addPhoto(
  db: PrismaClient,
  {
    storage,
    cleaner,
    orphaned,
  }: { storage: PhotoStorage; cleaner: ImageCleaner; orphaned: Orphaned },
  input: PhotoAddition,
) {
  const { organizationId, actorAccountId, assetId, file } = input;
  // What the change would refuse anyway is refused before the costly part.
  await inOrganization(
    db,
    organizationId,
    async (tx) => {
      await findEditableAsset(tx, organizationId, assetId);
      roomFor(await photosOf(tx, assetId));
    },
    WAIT_LIMITS,
  );
  const { data } = await cleaner.clean(file);
  const id = randomUUID();
  const key = photoKey(organizationId, assetId, id);
  try {
    await storage.put(key, data);
  } catch (error) {
    // A call that timed out may still have written it.
    orphaned(key, error);
    throw error;
  }
  // Whether the failure can be of a commit that did happen.
  let committing = false;
  let photo;
  try {
    photo = await changingPhotos(db, input, async (tx) => {
      const photos = await photosOf(tx, assetId);
      const created = await tx.assetPhoto.create({
        data: {
          id,
          organizationId,
          assetId,
          slot: roomFor(photos),
          main: photos.length === 0,
        },
        select: SELECT,
      });
      await recordAudit(tx, {
        organizationId,
        actorAccountId,
        action: "asset.photo_added",
        entityId: assetId,
        after: { photoId: id },
      });
      committing = true;
      return created;
    });
  } catch (error) {
    try {
      // An object a row names must stay: past the last statement, ask first,
      // and behind the lock. A commit whose answer was lost may still be under
      // way, and it holds the lock until it ends.
      const written =
        committing &&
        (await inOrganization(
          db,
          organizationId,
          async (tx) => {
            await lockOrganization(tx, organizationId);
            return tx.assetPhoto.findFirst({
              where: { id },
              select: { id: true },
            });
          },
          options,
        ));
      if (!written) await storage.remove(key);
    } catch (cleanup) {
      orphaned(key, cleanup);
    }
    throw error;
  }
  return view(storage, organizationId, assetId, photo);
}

/**
 * Make a photo the main one of its asset. Choosing the one that already is
 * changes nothing. The caller must authorize first; it is checked again once
 * locked.
 */
export async function chooseMainPhoto(
  db: PrismaClient,
  storage: PhotoStorage,
  input: PhotoChange & { photoId: string },
) {
  const { organizationId, actorAccountId, assetId, photoId } = input;
  await changingPhotos(db, input, async (tx) => {
    const photos = await photosOf(tx, assetId);
    const chosen = photos.find((photo) => photo.id === photoId);
    if (!chosen) throw new PhotoNotFound();
    if (chosen.main) return;
    const previous = photos.find((photo) => photo.main);
    // Taken from one before it is given to the other: the database allows one.
    if (previous)
      await tx.assetPhoto.update({
        where: { id: previous.id },
        data: { main: false },
        select: { id: true },
      });
    await tx.assetPhoto.update({
      where: { id: photoId },
      data: { main: true },
      select: { id: true },
    });
    await recordAudit(tx, {
      organizationId,
      actorAccountId,
      action: "asset.main_photo_changed",
      entityId: assetId,
      before: { photoId: previous?.id ?? null },
      after: { photoId },
    });
  });
  return view(storage, organizationId, assetId, { id: photoId, main: true });
}

/**
 * Remove a photo; if it was the main one, the oldest of the rest takes its
 * place. The row goes under the lock and the object once that is committed: an
 * object that stays is reported, and the photo is gone all the same. The caller
 * must authorize first; it is checked again once locked.
 */
export async function removePhoto(
  db: PrismaClient,
  { storage, orphaned }: { storage: PhotoStorage; orphaned: Orphaned },
  input: PhotoChange & { photoId: string },
): Promise<void> {
  const { organizationId, actorAccountId, assetId, photoId } = input;
  await changingPhotos(db, input, async (tx) => {
    const photos = await photosOf(tx, assetId);
    const gone = photos.find((photo) => photo.id === photoId);
    if (!gone) throw new PhotoNotFound();
    await tx.assetPhoto.delete({
      where: { id: photoId },
      select: { id: true },
    });
    const next = gone.main
      ? photos.find((photo) => photo.id !== photoId)
      : undefined;
    if (next)
      await tx.assetPhoto.update({
        where: { id: next.id },
        data: { main: true },
        select: { id: true },
      });
    await recordAudit(tx, {
      organizationId,
      actorAccountId,
      action: "asset.photo_removed",
      entityId: assetId,
      before: { photoId },
      ...(next && { after: { mainPhotoId: next.id } }),
    });
  });
  const key = photoKey(organizationId, assetId, photoId);
  try {
    await storage.remove(key);
  } catch (error) {
    orphaned(key, error);
  }
}
