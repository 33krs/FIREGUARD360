// The checklist of a category: what is looked at when an asset of it is
// inspected. It is replaced as a whole, which changes no inspection already
// made: each keeps its own copy of the items.
import type { PrismaClient } from "../../../generated/prisma/client";
import {
  inOrganization,
  WAIT_LIMITS,
} from "../../../common/organization-scope";
import { recordAudit } from "../../auditoria";
import {
  assertStillManagesMaintenance,
  lockOrganization,
} from "../../organizaciones";
import {
  readChecklist,
  storedItems,
  type ChecklistItem,
} from "../dominio/inspection";
import { InvalidMaintenance, MaintenanceCategoryNotFound } from "./refusals";
import { options } from "./records";

/** A checklist as the API answers it. */
export interface ChecklistView {
  categoryId: string;
  /** Starts at 1 and grows by one each time it is replaced. */
  version: number;
  items: ChecklistItem[];
  updatedAt: string;
}

const SELECT = {
  categoryId: true,
  version: true,
  items: true,
  updatedAt: true,
} as const;

function view(row: {
  categoryId: string;
  version: number;
  items: unknown;
  updatedAt: Date;
}): ChecklistView {
  return {
    categoryId: row.categoryId,
    version: row.version,
    items: storedItems(row.items),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/**
 * The checklist of a category of the organization, or null when it has none.
 * A category that is not the organization's is not found.
 */
export async function getChecklist(
  db: PrismaClient,
  organizationId: string,
  categoryId: string,
): Promise<ChecklistView | null> {
  return inOrganization(
    db,
    organizationId,
    async (tx) => {
      const category = await tx.category.findFirst({
        where: { id: categoryId, organizationId },
        select: { id: true },
      });
      if (!category) throw new MaintenanceCategoryNotFound();
      const row = await tx.checklist.findFirst({
        where: { categoryId, organizationId },
        select: SELECT,
      });
      return row && view(row);
    },
    WAIT_LIMITS,
  );
}

/**
 * Set the checklist of a category: `items`, a list of 1 to 50 of `text` and
 * `critical`, in the order they are looked at. The first time it is version 1;
 * after that each replacement adds one. The caller must authorize first; it is
 * checked again once locked.
 */
export async function replaceChecklist(
  db: PrismaClient,
  input: {
    organizationId: string;
    /** Who changes it, taken from their authenticated session. */
    actorAccountId: string;
    categoryId: string;
    fields: Readonly<Record<string, unknown>>;
  },
): Promise<ChecklistView> {
  const { organizationId, actorAccountId, categoryId } = input;
  const items = readChecklist(input.fields);
  if (!items) throw new InvalidMaintenance();
  return inOrganization(
    db,
    organizationId,
    async (tx) => {
      await lockOrganization(tx, organizationId);
      await assertStillManagesMaintenance(tx, organizationId, actorAccountId);
      const category = await tx.category.findFirst({
        where: { id: categoryId, organizationId },
        select: { id: true },
      });
      if (!category) throw new MaintenanceCategoryNotFound();
      const current = await tx.checklist.findFirst({
        where: { categoryId, organizationId },
        select: { id: true, version: true },
      });
      const version = (current?.version ?? 0) + 1;
      const row = current
        ? await tx.checklist.update({
            where: { id: current.id },
            data: { items, version, updatedAt: new Date() },
            select: { id: true, ...SELECT },
          })
        : await tx.checklist.create({
            data: { organizationId, categoryId, items, version },
            select: { id: true, ...SELECT },
          });
      await recordAudit(tx, {
        organizationId,
        actorAccountId,
        action: "checklist.replaced",
        entityId: row.id,
        after: {
          categoryId,
          version,
          items: items.length,
          criticalItems: items.filter(({ critical }) => critical).length,
        },
      });
      return view(row);
    },
    options,
  );
}
