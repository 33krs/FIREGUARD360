import type { PrismaClient } from "../../../generated/prisma/client";
import { systemClock, type Clock } from "../../../common/clock";
import {
  inOrganization,
  WAIT_LIMITS,
  type OrganizationTransaction,
} from "../../../common/organization-scope";
import { calendarDayIn } from "../dominio/dates";
import { dueItems, type DueItem } from "../dominio/due";
import { day } from "./records";

/**
 * What is due and what is late: for every active plan, each asset it covers
 * that is not deleted nor decommissioned, with the day it is due, from the
 * earliest. Nothing is stored: it is computed from the plans and the orders
 * carried out. Reads inside the organization of the transaction given.
 */
export async function dueIn(
  tx: OrganizationTransaction,
  today: string,
): Promise<DueItem[]> {
  const rows = await tx.maintenancePlan.findMany({
    where: { active: true },
    select: {
      id: true,
      name: true,
      categoryId: true,
      assetId: true,
      intervalMonths: true,
      intervalDays: true,
      firstDate: true,
    },
  });
  if (rows.length === 0) return [];
  const plans = rows.map((row) => ({ ...row, firstDate: day(row.firstDate) }));
  const categoryIds = plans.flatMap(({ categoryId }) => categoryId ?? []);
  const assetIds = plans.flatMap(({ assetId }) => assetId ?? []);
  const assets = await tx.asset.findMany({
    where: {
      deletedAt: null,
      state: { not: "DE_BAJA" },
      OR: [{ categoryId: { in: categoryIds } }, { id: { in: assetIds } }],
    },
    select: { id: true, code: true, name: true, categoryId: true },
  });
  const done = await tx.workOrder.findMany({
    where: {
      kind: "PREVENTIVA",
      status: "REALIZADA",
      planId: { in: plans.map(({ id }) => id) },
    },
    select: { planId: true, assetId: true, doneOn: true },
  });
  return dueItems(
    plans,
    assets,
    done.flatMap(({ planId, assetId, doneOn }) =>
      planId && doneOn ? [{ planId, assetId, doneOn: day(doneOn) }] : [],
    ),
    today,
  );
}

/**
 * The due list of an organization, with today's day in America/Santiago from
 * the clock. The caller must authorize first.
 */
export async function listDue(
  db: PrismaClient,
  organizationId: string,
  clock: Clock = systemClock,
): Promise<DueItem[]> {
  const today = calendarDayIn(clock());
  return inOrganization(
    db,
    organizationId,
    (tx) => dueIn(tx, today),
    WAIT_LIMITS,
  );
}
