import type { PrismaClient } from "../../../generated/prisma/client";
import { roleGrants } from "../../identidad";
import {
  inOrganization,
  WAIT_LIMITS,
} from "../../../common/organization-scope";
import { readQrToken } from "../dominio/qr-token";
import { AssetNotFound } from "./assets";

/**
 * Whose asset a scanned token is, for an account that may read it. A token that
 * is unknown, replaced or of a deleted asset, and one of an organization where
 * the account cannot read, are all the same `AssetNotFound`: the answer never
 * says that a token exists. The account must come from the authenticated
 * session.
 */
export async function findAssetByQrToken(
  db: PrismaClient,
  accountId: string,
  token: string,
) {
  const qrToken = readQrToken(token);
  if (!qrToken) throw new AssetNotFound();
  // The only read of an asset before its organization is known.
  const [{ organizationId }] = await db.$queryRaw<
    { organizationId: string | null }[]
  >`SELECT organization_of_qr_token(${qrToken}) AS "organizationId"`;
  if (!organizationId) throw new AssetNotFound();
  return inOrganization(
    db,
    organizationId,
    async (tx) => {
      const membership = await tx.user.findUnique({
        where: { organizationId_accountId: { organizationId, accountId } },
        select: { role: true },
      });
      if (!membership || !roleGrants(membership.role, "read"))
        throw new AssetNotFound();
      const asset = await tx.asset.findFirst({
        where: { qrToken, organizationId, deletedAt: null },
        select: { id: true },
      });
      if (!asset) throw new AssetNotFound();
      return { organizationId, assetId: asset.id };
    },
    WAIT_LIMITS,
  );
}
