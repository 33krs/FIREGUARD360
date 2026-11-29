import type { OrganizationTransaction } from "../../../common/organization-scope";

/** The caller stopped being an administrator after being authorized. */
export class NotAnAdministrator extends Error {}

/**
 * The guard answered before the organization was locked. Call this after
 * locking it, so someone removed meanwhile cannot finish the change.
 */
export async function assertStillAdministrator(
  tx: Pick<OrganizationTransaction, "user">,
  organizationId: string,
  accountId: string,
): Promise<void> {
  const membership = await tx.user.findUnique({
    where: { organizationId_accountId: { organizationId, accountId } },
    select: { role: true },
  });
  if (membership?.role !== "Administrador") throw new NotAnAdministrator();
}
