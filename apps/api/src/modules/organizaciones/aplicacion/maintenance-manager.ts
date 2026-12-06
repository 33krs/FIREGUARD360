import { roleGrants } from "../../identidad";
import type { OrganizationTransaction } from "../../../common/organization-scope";

/** The caller stopped being allowed to manage maintenance after being authorized. */
export class NotAMaintenanceManager extends Error {}

/**
 * The guard answered before the organization was locked. Call this after
 * locking it, so someone demoted or removed meanwhile cannot finish the change.
 * It asks for `maintenance:manage`, which is not `inventory:manage`: a role
 * could have one and not the other.
 */
export async function assertStillManagesMaintenance(
  tx: Pick<OrganizationTransaction, "user">,
  organizationId: string,
  accountId: string,
): Promise<void> {
  const membership = await tx.user.findUnique({
    where: { organizationId_accountId: { organizationId, accountId } },
    select: { role: true },
  });
  if (!membership || !roleGrants(membership.role, "maintenance:manage"))
    throw new NotAMaintenanceManager();
}
