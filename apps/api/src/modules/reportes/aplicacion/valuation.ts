import type { PrismaClient } from "../../../generated/prisma/client";
import { systemClock, type Clock } from "../../../common/clock";
import { listAssetValues, readAssetValues } from "../../inventario";
import { calendarDayIn } from "../../mantenciones";
import { currentValue, totalOf } from "../dominio/valuation";

/** What the inventory is worth today. The caller must authorize first. */
export const valueInventory = async (
  db: PrismaClient,
  organizationId: string,
  clock: Clock = systemClock,
) => totalOf(await listAssetValues(db, organizationId), calendarDayIn(clock()));

/**
 * What an asset is worth today: null without the data, or when it is DE_BAJA.
 * The caller must authorize first.
 */
export async function valueAsset(
  db: PrismaClient,
  organizationId: string,
  assetId: string,
  clock: Clock = systemClock,
) {
  const values = await readAssetValues(db, organizationId, assetId);
  return {
    currentValue: values && currentValue(values, calendarDayIn(clock())),
  };
}
