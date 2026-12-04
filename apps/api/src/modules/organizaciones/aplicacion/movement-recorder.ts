import { roleGrants } from "../../identidad";
import type { OrganizationTransaction } from "../../../common/organization-scope";

/** The caller stopped being allowed to record movements after being authorized. */
export class NotAMovementRecorder extends Error {}

/**
 * The guard answered before the organization was locked. Call this after
 * locking it, so someone demoted or removed meanwhile cannot finish the
 * movement. It asks for `movement:record`, which is not `inventory:manage`: an
 * operator records movements without managing the inventory.
 */
export async function assertStillRecordsMovements(
  tx: Pick<OrganizationTransaction, "user">,
  organizationId: string,
  accountId: string,
): Promise<void> {
  const membership = await tx.user.findUnique({
    where: { organizationId_accountId: { organizationId, accountId } },
    select: { role: true },
  });
  if (!membership || !roleGrants(membership.role, "movement:record"))
    throw new NotAMovementRecorder();
}
