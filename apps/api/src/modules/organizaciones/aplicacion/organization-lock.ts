import type { OrganizationTransaction } from "../../../common/organization-scope";

/**
 * Hold the organization until the transaction ends, so changes that must check
 * its other rows first run one at a time. NO KEY lets rows that reference the
 * organization still be written. Use it in a read committed transaction.
 */
export async function lockOrganization(
  tx: Pick<OrganizationTransaction, "$queryRaw">,
  organizationId: string,
): Promise<void> {
  await tx.$queryRaw`
    SELECT id FROM "Organization" WHERE id = ${organizationId}::uuid
    FOR NO KEY UPDATE
  `;
}
