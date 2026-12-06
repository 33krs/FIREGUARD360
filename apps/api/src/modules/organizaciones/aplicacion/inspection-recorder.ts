import type { UserRole } from "../../../generated/prisma/client";
import { roleGrants } from "../../identidad";
import type { OrganizationTransaction } from "../../../common/organization-scope";

/** The caller stopped being allowed to record inspections after being authorized. */
export class NotAnInspector extends Error {}

/**
 * The guard answered before the organization was locked. Call this after
 * locking it, so someone demoted or removed meanwhile cannot sign the
 * inspection. It asks for `inspection:record`, which is not
 * `maintenance:manage`: an operator inspects without managing maintenance.
 * Returns the role the account has now, which is the one that signs.
 */
export async function assertStillRecordsInspections(
  tx: Pick<OrganizationTransaction, "user">,
  organizationId: string,
  accountId: string,
): Promise<{ userId: string; role: UserRole }> {
  const membership = await tx.user.findUnique({
    where: { organizationId_accountId: { organizationId, accountId } },
    select: { id: true, role: true },
  });
  if (!membership || !roleGrants(membership.role, "inspection:record"))
    throw new NotAnInspector();
  return { userId: membership.id, role: membership.role };
}
