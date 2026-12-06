// What the other modules ask of maintenance to keep an asset's state in step
// with its orders: an asset is in maintenance only while it has an open order.
import type { OrganizationTransaction } from "../../../common/organization-scope";
import type { AuditEntry } from "../../auditoria";
import { REASONS } from "../dominio/order";

/** Whether the asset has any order, which is history that stays. */
export async function hasWorkOrders(
  tx: Pick<OrganizationTransaction, "workOrder">,
  assetId: string,
): Promise<boolean> {
  const found = await tx.workOrder.findFirst({
    where: { assetId },
    select: { id: true },
  });
  return found !== null;
}

/**
 * Whether the asset has any inspection, which is history that stays: one that
 * found nothing wrong opened no order, and is still a record of the asset.
 */
export async function hasInspections(
  tx: Pick<OrganizationTransaction, "inspection">,
  assetId: string,
): Promise<boolean> {
  const found = await tx.inspection.findFirst({
    where: { assetId },
    select: { id: true },
  });
  return found !== null;
}

/** Whether the asset has an order not yet carried out nor cancelled. */
export async function hasOpenWorkOrder(
  tx: Pick<OrganizationTransaction, "workOrder">,
  assetId: string,
): Promise<boolean> {
  const found = await tx.workOrder.findFirst({
    where: { assetId, status: "ABIERTA" },
    select: { id: true },
  });
  return found !== null;
}

/**
 * Open the corrective order of an asset that is created in maintenance, so that
 * every period in maintenance has a reason and an end. The asset already has the
 * state, so nothing about it changes. The caller records what is returned with
 * the other records of its change, inside the same transaction.
 */
export async function openOrderForNewAsset(
  tx: Pick<OrganizationTransaction, "workOrder">,
  author: { organizationId: string; actorAccountId: string },
  assetId: string,
): Promise<AuditEntry> {
  const { organizationId, actorAccountId } = author;
  const { id } = await tx.workOrder.create({
    data: {
      organizationId,
      assetId,
      kind: "CORRECTIVA",
      reason: REASONS.NEW_ASSET,
      openedByAccountId: actorAccountId,
    },
    select: { id: true },
  });
  return {
    organizationId,
    actorAccountId,
    action: "work_order.opened",
    entityId: id,
    after: {
      assetId,
      kind: "CORRECTIVA",
      planId: null,
      assetState: "EN_MANTENCION",
    },
  };
}
