import type { PrismaClient } from "../../../generated/prisma/client";
import {
  inOrganization,
  WAIT_LIMITS,
  type OrganizationTransaction,
} from "../../../common/organization-scope";
import { calendarDayIn, dueIn } from "../../mantenciones";
import { alertsOn, type AlertSources } from "../dominio/alerts";

const asDate = (day: string) => new Date(`${day}T00:00:00.000Z`);
const asDay = (date: Date) => date.toISOString().slice(0, 10);

/** The organizations that still have the run of a day to do. */
export async function organizationsDue(
  db: PrismaClient,
  day: string,
): Promise<string[]> {
  const rows = await db.$queryRaw<{ organizationId: string }[]>`
    SELECT * FROM organizations_due_for_alerts(${day}::date)
  `;
  return rows.map(({ organizationId }) => organizationId);
}

/**
 * The first day whose failed inspections have not all been told: the day of the
 * last run before today, or yesterday when there is none.
 */
async function lastRunBefore(
  tx: OrganizationTransaction,
  today: string,
): Promise<Date> {
  const last = await tx.alertRun.findFirst({
    where: { day: { lt: asDate(today) } },
    orderBy: { day: "desc" },
    select: { day: true },
  });
  return last?.day ?? new Date(asDate(today).getTime() - 86_400_000);
}

/** What the organization of the transaction has that could raise an alert. */
async function sourcesIn(
  tx: OrganizationTransaction,
  today: string,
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
  // A critical failure is told while its order is open, and also once when it
  // was resolved before a run could see it.
  const inspections = await tx.inspection.findMany({
    where: {
      outcome: "REPROBADA",
      OR: [
        { correctiveOrderId: { in: open.map(({ id }) => id) } },
        { inspectedAt: { gte: await lastRunBefore(tx, today) } },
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

/** Who hears of new alerts: the material managers, or else the administrators. */
async function recipientsIn(
  tx: OrganizationTransaction,
): Promise<{ id: string }[]> {
  for (const role of ["EncargadoMaterial", "Administrador"] as const) {
    const members = await tx.user.findMany({
      where: { role, accountId: { not: null } },
      select: { id: true },
    });
    if (members.length) return members;
  }
  return [];
}

/**
 * Raise the alerts of an organization for a day, once: the day is claimed in
 * the same transaction, so a failure leaves it to be done again, and a second
 * server waits and finds it done. An alert already raised is not raised again.
 * When some are new, their summary is queued in the same transaction. Answers
 * how many were added.
 */
export async function raiseAlerts(
  db: PrismaClient,
  organizationId: string,
  today: string,
): Promise<number> {
  return inOrganization(
    db,
    organizationId,
    async (tx) => {
      const claimed = await tx.alertRun.createMany({
        data: [{ organizationId, day: asDate(today) }],
        skipDuplicates: true,
      });
      if (claimed.count === 0) return 0;
      const alerts = alertsOn(await sourcesIn(tx, today), today);
      if (alerts.length === 0) return 0;
      const added = await tx.alert.createMany({
        data: alerts.map(({ referenceOn, ...alert }) => ({
          ...alert,
          organizationId,
          referenceOn: asDate(referenceOn),
          raisedOn: asDate(today),
        })),
        skipDuplicates: true,
      });
      if (added.count > 0)
        await tx.alertEmail.createMany({
          data: (await recipientsIn(tx)).map(({ id }) => ({
            organizationId,
            userId: id,
            day: asDate(today),
          })),
          skipDuplicates: true,
        });
      return added.count;
    },
    // Whatever the database defaults to: a second server must wait, not fail.
    { ...WAIT_LIMITS, isolationLevel: "ReadCommitted" },
  );
}
