import type { OrganizationTransaction } from "../../../common/organization-scope";
import { calendarDayIn, dueIn } from "../../mantenciones";
import type { AlertSources } from "../dominio/alerts";

export const asDate = (day: string) => new Date(`${day}T00:00:00.000Z`);
const asDay = (date: Date) => date.toISOString().slice(0, 10);

/**
 * What the organization of the transaction has that could raise an alert. A
 * failed inspection counts while its corrective order is open and, when
 * `resolvedSince` is given, also if it was made since then.
 */
export async function sourcesIn(
  tx: OrganizationTransaction,
  today: string,
  resolvedSince?: Date,
): Promise<AlertSources> {
  // Retired and deleted assets raise nothing.
  const assets = await tx.asset.findMany({
    where: { deletedAt: null, state: { not: "DE_BAJA" } },
    select: { id: true, expiryDate: true },
  });
  const live = new Set(assets.map(({ id }) => id));
  const loans = await tx.assignment.findMany({
    where: { closedById: null, dueOn: { lt: asDate(today) } },
    select: { id: true, assetId: true, dueOn: true },
  });
  const open = await tx.workOrder.findMany({
    where: { kind: "CORRECTIVA", status: "ABIERTA" },
    select: { id: true },
  });
  const inspections = await tx.inspection.findMany({
    where: {
      outcome: "REPROBADA",
      OR: [
        { correctiveOrderId: { in: open.map(({ id }) => id) } },
        ...(resolvedSince ? [{ inspectedAt: { gte: resolvedSince } }] : []),
      ],
    },
    select: { id: true, assetId: true, inspectedAt: true },
  });
  return {
    maintenance: await dueIn(tx, today),
    expiries: assets.flatMap(({ id, expiryDate }) =>
      expiryDate ? [{ assetId: id, expiresOn: asDay(expiryDate) }] : [],
    ),
    loans: loans.flatMap(({ id, assetId, dueOn }) =>
      dueOn && live.has(assetId)
        ? [{ assignmentId: id, assetId, dueOn: asDay(dueOn) }]
        : [],
    ),
    failures: inspections.flatMap(({ id, assetId, inspectedAt }) =>
      live.has(assetId)
        ? [
            {
              inspectionId: id,
              assetId,
              inspectedOn: calendarDayIn(inspectedAt),
            },
          ]
        : [],
    ),
  };
}
