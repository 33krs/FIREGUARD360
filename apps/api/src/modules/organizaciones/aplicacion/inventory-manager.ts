import { roleGrants } from "../../identidad";
import type { OrganizationTransaction } from "../../../common/organization-scope";

/** The caller stopped being allowed to manage inventory after being authorized. */
export class NotAnInventoryManager extends Error {}

/**
 * The guard answered before the organization was locked. Call this after
 * locking it, so someone demoted or removed meanwhile cannot finish the change.
 */
export async function assertStillManagesInventory(
  tx: Pick<OrganizationTransaction, "user">,
  organizationId: string,
  accountId: string,
): Promise<void> {
  const membership = await tx.user.findUnique({
    where: { organizationId_accountId: { organizationId, accountId } },
    select: { role: true },
  });
  if (!membership || !roleGrants(membership.role, "inventory:manage"))
    throw new NotAnInventoryManager();
}
