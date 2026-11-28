import type { Prisma, PrismaClient } from "./generated/prisma/client";
import { assertStillAdministrator } from "./administrator";
import { recordAudit } from "./audit";
import { forOrganization } from "./organization-scope";
import { expireInvitation } from "./pending-invitations";

/** The organization has no member with that identifier. */
export class MemberNotFound extends Error {}

/** Refused so that removing someone can never leave no administrator. */
export class OwnMembership extends Error {
  constructor() {
    super("You cannot remove yourself");
  }
}

interface RemovalInput {
  organizationId: string;
  memberId: string;
  /** The administrator, taken from their authenticated session. */
  removedByAccountId: string;
}

export async function listMembers(db: PrismaClient, organizationId: string) {
  const memberships = await forOrganization(db, organizationId).user.findMany({
    select: { id: true, role: true, accountId: true },
    orderBy: [{ id: "asc" }],
  });
  const accounts = await db.account.findMany({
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
}

/** Close the ways this account could join again without a new invitation. */
async function revokeInvitationsOf(
  tx: Prisma.TransactionClient,
  input: RemovalInput,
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
  for (const { id, expiresAt } of invitations) {
    if (expiresAt <= now) continue;
    await expireInvitation(tx, {
      organizationId: input.organizationId,
      invitationId: id,
      revokedByAccountId: input.removedByAccountId,
      expiresAt,
      now,
    });
  }
}

/** Delete the membership, never the account. The caller must authorize first. */
export async function removeMember(
  db: PrismaClient,
  input: RemovalInput,
): Promise<void> {
  // Read committed: each check made after the lock must see what the previous
  // holder committed.
  const options = { isolationLevel: "ReadCommitted" as const };
  await db.$transaction(async (tx) => {
    // Serializes with inviting and with other removals. NO KEY matters:
    // accepting holds an invitation and then references the organization, which
    // FOR UPDATE would block while this waits for that invitation.
    await tx.$queryRaw`
      SELECT id FROM "Organization" WHERE id = ${input.organizationId}::uuid
      FOR NO KEY UPDATE
    `;
    await assertStillAdministrator(
      tx,
      input.organizationId,
      input.removedByAccountId,
    );
    const member = await tx.user.findFirst({
      where: { id: input.memberId, organizationId: input.organizationId },
      select: { accountId: true, role: true },
    });
    if (!member) throw new MemberNotFound();
    if (member.accountId === input.removedByAccountId)
      throw new OwnMembership();
    await tx.user.delete({ where: { id: input.memberId } });
    if (member.accountId)
      await revokeInvitationsOf(tx, input, member.accountId);
    await recordAudit(tx, {
      organizationId: input.organizationId,
      actorAccountId: input.removedByAccountId,
      action: "member.removed",
      entityId: input.memberId,
      before: { accountId: member.accountId, role: member.role },
    });
  }, options);
}
