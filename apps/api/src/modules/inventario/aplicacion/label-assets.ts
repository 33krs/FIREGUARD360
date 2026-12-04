// The assets a sheet of labels is made for.
import type { PrismaClient } from "../../../generated/prisma/client";
import { PlaceNotFound } from "../../organizaciones";
import {
  inOrganization,
  WAIT_LIMITS,
  type OrganizationTransaction,
} from "../../../common/organization-scope";
import {
  AssetDecommissioned,
  AssetNotFound,
  cartsIn,
  placeAndInside,
} from "./assets";

/** Named assets, or what a place or a cart holds. */
export type LabelSelection =
  | { assetIds: readonly string[] }
  | { placeId: string }
  | { containerId: string };

export interface AssetToLabel {
  code: string;
  name: string;
  qrToken: string;
}

const SELECT = {
  code: true,
  name: true,
  qrToken: true,
  state: true,
} as const;

const toLabel = ({ code, name, qrToken }: AssetToLabel): AssetToLabel => ({
  code,
  name,
  qrToken,
});

/** What a place holds, as the list has it: its inner places and their carts. */
async function inPlace(tx: OrganizationTransaction, placeId: string) {
  const places = await placeAndInside(tx, placeId);
  if (places.length === 0) throw new PlaceNotFound();
  const carts = await cartsIn(tx, places);
  return {
    OR: [{ placeId: { in: places } }, { containerId: { in: carts } }],
  };
}

/** What is inside a cart; an asset that holds nothing gives nothing. */
async function inCart(tx: OrganizationTransaction, containerId: string) {
  const cart = await tx.asset.findFirst({
    where: { id: containerId, deletedAt: null },
    select: { id: true },
  });
  if (!cart) throw new AssetNotFound();
  return { containerId };
}

/** Every asset named, or none: a sheet with some missing would go unnoticed. */
async function named(
  tx: OrganizationTransaction,
  assetIds: readonly string[],
): Promise<AssetToLabel[]> {
  const found = await tx.asset.findMany({
    where: { id: { in: [...assetIds] }, deletedAt: null },
    select: SELECT,
  });
  if (found.length < assetIds.length) throw new AssetNotFound();
  if (found.some(({ state }) => state === "DE_BAJA"))
    throw new AssetDecommissioned("A decommissioned asset has no label");
  return found.map(toLabel);
}

/**
 * Without the deleted and the retired, in no particular order. For a place or a
 * cart at most `limit` and one more are read, so that the caller can tell there
 * are too many; the named ones are bounded by whoever names them.
 */
export async function listAssetsForLabels(
  db: PrismaClient,
  organizationId: string,
  selection: LabelSelection,
  limit: number,
): Promise<AssetToLabel[]> {
  return inOrganization(
    db,
    organizationId,
    async (tx) => {
      if ("assetIds" in selection) return named(tx, selection.assetIds);
      const held =
        "placeId" in selection
          ? await inPlace(tx, selection.placeId)
          : await inCart(tx, selection.containerId);
      const found = await tx.asset.findMany({
        where: { deletedAt: null, state: { not: "DE_BAJA" }, ...held },
        select: SELECT,
        take: limit + 1,
      });
      return found.map(toLabel);
    },
    WAIT_LIMITS,
  );
}
