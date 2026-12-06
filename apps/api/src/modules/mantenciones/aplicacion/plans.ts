import type { PrismaClient } from "../../../generated/prisma/client";
import { recordAudit } from "../../auditoria";
import {
  assertStillManagesMaintenance,
  lockOrganization,
} from "../../organizaciones";
import {
  canonicalOrganizationId as canonicalUuid,
  inOrganization,
  WAIT_LIMITS,
  type OrganizationTransaction,
} from "../../../common/organization-scope";
import { readNewPlan, readPlanChanges, type NewPlan } from "../dominio/plan";
import {
  InvalidMaintenance,
  MaintenanceAssetNotFound,
  MaintenanceCategoryNotFound,
  MaintenanceRefused,
  PlanNotFound,
  REFUSALS,
} from "./refusals";
import { date, day, options } from "./records";

const SELECT = {
  id: true,
  name: true,
  categoryId: true,
  assetId: true,
  intervalMonths: true,
  intervalDays: true,
  firstDate: true,
  active: true,
  createdAt: true,
} as const;

interface Row {
  id: string;
  name: string;
  categoryId: string | null;
  assetId: string | null;
  intervalMonths: number | null;
  intervalDays: number | null;
  firstDate: Date;
  active: boolean;
  createdAt: Date;
}

/** A plan as the API answers it. */
export interface PlanView {
  id: string;
  name: string;
  /** What it covers: a category or an asset, the other is null. */
  categoryId: string | null;
  assetId: string | null;
  /** How often it repeats: months or days, the other is null. */
  intervalMonths: number | null;
  intervalDays: number | null;
  /** `YYYY-MM-DD`: when it is due for an asset that never had it done. */
  firstDate: string;
  /** An archived plan is not due any more and takes no orders. */
  active: boolean;
  createdAt: string;
}

function view(row: Row): PlanView {
  return {
    id: row.id,
    name: row.name,
    categoryId: row.categoryId,
    assetId: row.assetId,
    intervalMonths: row.intervalMonths,
    intervalDays: row.intervalDays,
    firstDate: day(row.firstDate),
    active: row.active,
    createdAt: row.createdAt.toISOString(),
  };
}

/** What the audit keeps of a plan: never its name, which is free text. */
const state = (row: Row) => ({
  categoryId: row.categoryId,
  assetId: row.assetId,
  intervalMonths: row.intervalMonths,
  intervalDays: row.intervalDays,
  firstDate: day(row.firstDate),
  active: row.active,
});

const FIELDS = [
  "name",
  "intervalMonths",
  "intervalDays",
  "firstDate",
  "active",
] as const;

/** The plan, which is not found when it is of another organization. */
async function findPlan(
  tx: Pick<OrganizationTransaction, "maintenancePlan">,
  organizationId: string,
  planId: string,
): Promise<Row> {
  const row = await tx.maintenancePlan.findFirst({
    where: { id: planId, organizationId },
    select: SELECT,
  });
  if (!row) throw new PlanNotFound();
  return row;
}

/** What a plan covers must exist, and an asset must not be decommissioned. */
async function assertCoverable(
  tx: Pick<OrganizationTransaction, "asset" | "category">,
  organizationId: string,
  plan: Pick<NewPlan, "categoryId" | "assetId">,
): Promise<void> {
  if (plan.categoryId) {
    const category = await tx.category.findFirst({
      where: { id: plan.categoryId, organizationId },
      select: { id: true },
    });
    if (!category) throw new MaintenanceCategoryNotFound();
  }
  if (plan.assetId) {
    const asset = await tx.asset.findFirst({
      where: { id: plan.assetId, organizationId, deletedAt: null },
      select: { state: true },
    });
    if (!asset) throw new MaintenanceAssetNotFound();
    if (asset.state === "DE_BAJA")
      throw new MaintenanceRefused(REFUSALS.ASSET_DECOMMISSIONED);
  }
}

interface PlanChange {
  organizationId: string;
  /** Who changes it, taken from their authenticated session. */
  actorAccountId: string;
  /** The fields as received; they are read here. */
  fields: Readonly<Record<string, unknown>>;
}

/**
 * Make a plan for a category or an asset. The caller must authorize first; it
 * is checked again once locked.
 */
export async function createPlan(
  db: PrismaClient,
  input: PlanChange,
): Promise<PlanView> {
  const { organizationId, actorAccountId } = input;
  const plan = readNewPlan(input.fields, { id: canonicalUuid });
  if (!plan) throw new InvalidMaintenance();
  return inOrganization(
    db,
    organizationId,
    async (tx) => {
      await lockOrganization(tx, organizationId);
      await assertStillManagesMaintenance(tx, organizationId, actorAccountId);
      await assertCoverable(tx, organizationId, plan);
      const row = await tx.maintenancePlan.create({
        data: { organizationId, ...plan, firstDate: date(plan.firstDate) },
        select: SELECT,
      });
      await recordAudit(tx, {
        organizationId,
        actorAccountId,
        action: "maintenance_plan.created",
        entityId: row.id,
        after: state(row),
      });
      return view(row);
    },
    options,
  );
}

/**
 * Change the fields sent and no others; what it covers is never one of them.
 * What the plan already has changes nothing. The caller must authorize first; it
 * is checked again once locked.
 */
export async function updatePlan(
  db: PrismaClient,
  input: PlanChange & { planId: string },
): Promise<PlanView> {
  const { organizationId, actorAccountId, planId } = input;
  const changes = readPlanChanges(input.fields);
  if (!changes) throw new InvalidMaintenance();
  return inOrganization(
    db,
    organizationId,
    async (tx) => {
      await lockOrganization(tx, organizationId);
      await assertStillManagesMaintenance(tx, organizationId, actorAccountId);
      const current = await findPlan(tx, organizationId, planId);
      const was = { ...state(current), name: current.name };
      const changed = FIELDS.filter(
        (field) =>
          changes[field] !== undefined && changes[field] !== was[field],
      );
      if (changed.length === 0) return view(current);
      const row = await tx.maintenancePlan.update({
        where: { id: planId },
        data: {
          ...changes,
          ...(changes.firstDate && { firstDate: date(changes.firstDate) }),
        },
        select: SELECT,
      });
      await recordAudit(tx, {
        organizationId,
        actorAccountId,
        action: "maintenance_plan.updated",
        entityId: planId,
        before: state(current),
        after: { ...state(row), changed },
      });
      return view(row);
    },
    options,
  );
}

/** The plans of the organization, archived ones too, by name. */
export async function listPlans(
  db: PrismaClient,
  organizationId: string,
): Promise<PlanView[]> {
  const rows = await inOrganization(
    db,
    organizationId,
    (tx) =>
      tx.maintenancePlan.findMany({
        orderBy: [{ name: "asc" }, { id: "asc" }],
        select: SELECT,
      }),
    WAIT_LIMITS,
  );
  return rows.map(view);
}

/** One plan of the organization. */
export async function readPlan(
  db: PrismaClient,
  organizationId: string,
  planId: string,
): Promise<PlanView> {
  const row = await inOrganization(
    db,
    organizationId,
    (tx) => findPlan(tx, organizationId, planId),
    WAIT_LIMITS,
  );
  return view(row);
}
