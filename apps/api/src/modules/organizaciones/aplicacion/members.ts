import type { PrismaClient, UserRole } from "../../../generated/prisma/client";
import { assertStillAdministrator } from "./administrator";
import { recordAudit } from "../../auditoria";
import {
  inOrganization,
  WAIT_LIMITS,
  type OrganizationTransaction,
} from "../../../common/organization-scope";
import { expireInvitations } from "./pending-invitations";
import { unlinkMember } from "./people";

/** The organization has no member with that identifier. */
export class MemberNotFound extends Error {}

/**
 * Nobody acts on their own membership, so an organization can never be left
 * without an administrator.
 */
export class OwnMembership extends Error {}

interface RemovalInput {
  organizationId: string;
  memberId: string;
  /** The administrator, taken from their authenticated session. */
  removedByAccountId: string;
}

export function listMembers(db: PrismaClient, organizationId: string) {
  return inOrganization(
    db,
    organizationId,
    async (tx) => {
      const memberships = await tx.user.findMany({
        select: { id: true, role: true, accountId: true },
        orderBy: [{ id: "asc" }],
      });
      const accounts = await tx.account.findMany({
        where: {
          id: { in: memberships.flatMap(({ accountId }) => accountId ?? []) },
        },
        select: { id: true, emailCanonical: true },
      });
      const emails = new Map(
        accounts.map((account) => [account.id, account.emailCanonical]),
      );
      return memberships.map(({ id, role, accountId }) => ({
        id,
        email: emails.get(accountId ?? "") ?? null,
        role,
      }));
    },
    WAIT_LIMITS,
  );
}

/**
 * Close the ways this account could join again, or become an administrator
 * again, without a new invitation.
 */
async function revokeInvitationsOf(
  tx: OrganizationTransaction,
  input: { organizationId: string; revokedByAccountId: string },
  accountId: string,
): Promise<void> {
  const { emailCanonical } = await tx.account.findUniqueOrThrow({
    where: { id: accountId },
    select: { emailCanonical: true },
  });
  // Invitations do not keep their author; the audit event written with them does.
  const invitations = await tx.$queryRaw<{ id: string; expiresAt: Date }[]>`
    SELECT id, "expiresAt" FROM "Invitation"
    WHERE "organizationId" = ${input.organizationId}::uuid
      AND "consumedAt" IS NULL
      AND ("emailCanonical" = ${emailCanonical} OR id IN (
        SELECT "entityId" FROM "AuditEvent"
        WHERE "organizationId" = ${input.organizationId}::uuid
          AND action = 'invitation.issued'
          AND "actorAccountId" = ${accountId}::uuid
      ))
    ORDER BY id
    FOR UPDATE
  `;
  // Read the clock once every row is locked.
  const [{ now }] = await tx.$queryRaw<
    { now: Date }[]
  >`SELECT clock_timestamp() AS now`;
  await expireInvitations(tx, {
    organizationId: input.organizationId,
    revokedByAccountId: input.revokedByAccountId,
    now,
    invitations: invitations.filter(({ expiresAt }) => expiresAt > now),
  });
}

// Read committed: each check made after the lock must see what the previous
// holder committed. An import holds the lock for several seconds, so waiting
// for it must not run into Prisma's default limits.
const options = { isolationLevel: "ReadCommitted" as const, ...WAIT_LIMITS };

/**
 * Lock the organization, check that the actor is still an administrator and
 * find the member they act on.
 */
async function lockMember(
  tx: OrganizationTransaction,
  organizationId: string,
  actorAccountId: string,
  memberId: string,
) {
  // Serializes with inviting, removals and role changes. NO KEY matters:
  // accepting holds an invitation and then references the organization, which
  // FOR UPDATE would block while this waits for that invitation.
  await tx.$queryRaw`
    SELECT id FROM "Organization" WHERE id = ${organizationId}::uuid
    FOR NO KEY UPDATE
  `;
  await assertStillAdministrator(tx, organizationId, actorAccountId);
  const member = await tx.user.findFirst({
    where: { id: memberId, organizationId },
    select: { accountId: true, role: true },
  });
  if (!member) throw new MemberNotFound();
  return member;
}

/** Delete the membership, never the account. The caller must authorize first. */
export async function removeMember(
  db: PrismaClient,
  input: RemovalInput,
): Promise<void> {
  await inOrganization(
    db,
    input.organizationId,
    async (tx) => {
      const member = await lockMember(
        tx,
        input.organizationId,
        input.removedByAccountId,
        input.memberId,
      );
      if (member.accountId === input.removedByAccountId)
        throw new OwnMembership("You cannot remove yourself");
      // The person they are, if any, stays: only the link goes.
      await unlinkMember(
        tx,
        input.organizationId,
        input.removedByAccountId,
        input.memberId,
      );
      await tx.user.delete({ where: { id: input.memberId } });
      if (member.accountId)
        await revokeInvitationsOf(
          tx,
          {
            organizationId: input.organizationId,
            revokedByAccountId: input.removedByAccountId,
          },
          member.accountId,
        );
      await recordAudit(tx, {
        organizationId: input.organizationId,
        actorAccountId: input.removedByAccountId,
        action: "member.removed",
        entityId: input.memberId,
        before: { accountId: member.accountId, role: member.role },
      });
    },
    options,
  );
}

interface RoleChangeInput {
  organizationId: string;
  memberId: string;
  role: UserRole;
  /** The administrator, taken from their authenticated session. */
  changedByAccountId: string;
}

/**
 * Give a member another role. The role they already have changes nothing. The
 * caller must authorize first.
 */
export async function changeMemberRole(
  db: PrismaClient,
  input: RoleChangeInput,
): Promise<void> {
  const { organizationId, memberId, role, changedByAccountId } = input;
  await inOrganization(
    db,
    organizationId,
    async (tx) => {
      const member = await lockMember(
        tx,
        organizationId,
        changedByAccountId,
        memberId,
      );
      if (member.accountId === changedByAccountId)
        throw new OwnMembership("You cannot change your own role");
      if (member.role === role) return;
      await tx.user.update({ where: { id: memberId }, data: { role } });
      // Otherwise an invitation sent beforehand could make them one again.
      if (member.role === "Administrador" && member.accountId)
        await revokeInvitationsOf(
          tx,
          { organizationId, revokedByAccountId: changedByAccountId },
          member.accountId,
        );
      await recordAudit(tx, {
        organizationId,
        actorAccountId: changedByAccountId,
        action: "member.role_changed",
        entityId: memberId,
        before: { role: member.role },
        after: { role },
      });
    },
    options,
  );
}
