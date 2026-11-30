import type { PrismaClient } from "../../../generated/prisma/client";
import {
  inOrganization,
  WAIT_LIMITS,
  type OrganizationTransaction,
} from "../../../common/organization-scope";

/**
 * The name of the organization and the account's role there, or nothing when
 * the membership has ended.
 */
async function membership(
  tx: OrganizationTransaction,
  organizationId: string,
  accountId: string,
) {
  const user = await tx.user.findUnique({
    where: { organizationId_accountId: { organizationId, accountId } },
    select: { role: true },
  });
  if (!user) return null;
  const [organization] = await tx.$queryRaw<{ name: string }[]>`
    SELECT name FROM "Organization" WHERE id = ${organizationId}::uuid
  `;
  return { id: organizationId, name: organization.name, role: user.role };
}

/**
 * The account of a session and the organizations it is a member of, by name.
 * The account must come from the authenticated session.
 */
export async function readSession(db: PrismaClient, accountId: string) {
  const { emailCanonical } = await db.account.findUniqueOrThrow({
    where: { id: accountId },
    select: { emailCanonical: true },
  });
  // The one thing read across organizations: which ones to enter.
  const ids = await db.$queryRaw<{ id: string }[]>`
    SELECT organizations_of_account(${accountId}::uuid) AS id
  `;
  const organizations = [];
  // One at a time: each is read under row-level security, inside it.
  for (const { id } of ids) {
    const found = await inOrganization(
      db,
      id,
      (tx) => membership(tx, id, accountId),
      WAIT_LIMITS,
    );
    if (found) organizations.push(found);
  }
  organizations.sort(
    (a, b) => a.name.localeCompare(b.name, "es") || a.id.localeCompare(b.id),
  );
  return {
    account: { id: accountId, email: emailCanonical },
    organizations,
  };
}
