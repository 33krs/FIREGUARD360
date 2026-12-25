import type { PrismaClient } from "../../../generated/prisma/client";
import {
  inOrganization,
  WAIT_LIMITS,
} from "../../../common/organization-scope";
import { findAsset } from "./assets";

/** What the value of an asset is worked out from. */
const SELECT = {
  cost: true,
  residualValue: true,
  usefulLifeMonths: true,
  acquisitionDate: true,
} as const;

interface Row {
  cost: bigint | null;
  residualValue: bigint;
  usefulLifeMonths: number | null;
  acquisitionDate: Date | null;
}

// The amounts are bounded where they are stored, so a number holds them.
const values = (row: Row) => ({
  cost: row.cost === null ? null : Number(row.cost),
  residualValue: Number(row.residualValue),
  usefulLifeMonths: row.usefulLifeMonths,
  acquisitionDate: row.acquisitionDate?.toISOString().slice(0, 10) ?? null,
});

/**
 * The values of every asset of the organization, but the DE_BAJA and the
 * deleted. The caller must authorize first.
 */
export async function listAssetValues(
  db: PrismaClient,
  organizationId: string,
) {
  const rows = await inOrganization(
    db,
    organizationId,
    (tx) =>
      tx.asset.findMany({
        where: { deletedAt: null, state: { not: "DE_BAJA" } },
        select: SELECT,
      }),
    WAIT_LIMITS,
  );
  return rows.map(values);
}

/** The values of one asset, or null when it is DE_BAJA. */
export async function readAssetValues(
  db: PrismaClient,
  organizationId: string,
  assetId: string,
) {
  const row = await inOrganization(
    db,
    organizationId,
    (tx) => findAsset(tx, organizationId, assetId),
    WAIT_LIMITS,
  );
  return row.state === "DE_BAJA" ? null : values(row);
}
