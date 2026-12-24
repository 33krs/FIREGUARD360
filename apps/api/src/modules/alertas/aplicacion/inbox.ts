import type { PrismaClient } from "../../../generated/prisma/client";
import { systemClock, type Clock } from "../../../common/clock";
import {
  inOrganization,
  WAIT_LIMITS,
} from "../../../common/organization-scope";
import { calendarDayIn } from "../../mantenciones";
import { alertsOn, type Alert } from "../dominio/alerts";
import { sourcesIn } from "./sources";

/** One alert as the inbox names it. */
export interface StandingAlert extends Alert {
  assetCode: string;
  assetName: string;
  /** The maintenance plan, for a maintenance alert. */
  planName: string | null;
}

/**
 * What there is to warn about today in an organization, from the earliest day.
 * Stored alerts are not read: each one leaves with its cause. The caller must
 * authorize first.
 */
export async function listStandingAlerts(
  db: PrismaClient,
  organizationId: string,
  clock: Clock = systemClock,
): Promise<StandingAlert[]> {
  const today = calendarDayIn(clock());
  return inOrganization(
    db,
    organizationId,
    async (tx) => {
      const alerts = alertsOn(await sourcesIn(tx, today), today);
      const assets = await tx.asset.findMany({
        where: { id: { in: alerts.map(({ assetId }) => assetId) } },
        select: { id: true, code: true, name: true },
      });
      const plans = await tx.maintenancePlan.findMany({
        where: {
          id: {
            in: alerts.flatMap(({ kind, subjectId }) =>
              kind === "MANTENCION" ? [subjectId] : [],
            ),
          },
        },
        select: { id: true, name: true },
      });
      const asset = new Map(assets.map((found) => [found.id, found]));
      // Only a maintenance alert is about a plan.
      const planName = new Map(plans.map(({ id, name }) => [id, name]));
      return alerts
        .map((alert) => ({
          ...alert,
          assetCode: asset.get(alert.assetId)?.code ?? "",
          assetName: asset.get(alert.assetId)?.name ?? "",
          planName: planName.get(alert.subjectId) ?? null,
        }))
        .sort(
          (a, b) =>
            a.referenceOn.localeCompare(b.referenceOn) ||
            a.assetCode.localeCompare(b.assetCode) ||
            a.subjectId.localeCompare(b.subjectId),
        );
    },
    WAIT_LIMITS,
  );
}
