import type { OrganizationTransaction } from "../../../common/organization-scope";

/** The name of the organization of the transaction, for what is printed. */
export async function readOrganizationName(
  tx: Pick<OrganizationTransaction, "$queryRaw">,
  organizationId: string,
): Promise<string> {
  const [organization] = await tx.$queryRaw<{ name: string }[]>`
    SELECT name FROM "Organization" WHERE id = ${organizationId}::uuid
  `;
  return organization.name;
}
