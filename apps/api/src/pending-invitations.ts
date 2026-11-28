import type { Prisma, PrismaClient } from "./generated/prisma/client";
import { recordAudit } from "./audit";
import { forOrganization } from "./organization-scope";

/** The organization has no pending invitation with that identifier. */
export class InvitationNotPending extends Error {}

/** The person already joined, so there is nothing left to revoke. */
export class InvitationAlreadyAccepted extends Error {
  constructor() {
    super("Invitation already accepted");
  }
}

interface RevocationInput {
  organizationId: string;
  invitationId: string;
  /** The administrator, taken from their authenticated session. */
  revokedByAccountId: string;
}

/** What an administrator sees: never the token or its digest. */
export function listPendingInvitations(
  db: PrismaClient,
  organizationId: string,
) {
  return forOrganization(db, organizationId).invitation.findMany({
    where: { consumedAt: null, expiresAt: { gt: new Date() } },
    select: { id: true, emailCanonical: true, role: true, expiresAt: true },
    orderBy: [{ expiresAt: "asc" }, { id: "asc" }],
  });
}

/**
 * Expire an invitation the caller has locked and found pending, and record who
 * did it.
 */
export async function expireInvitation(
  tx: Prisma.TransactionClient,
  input: RevocationInput & { expiresAt: Date; now: Date },
): Promise<void> {
  await tx.invitation.update({
    where: { id: input.invitationId },
    data: { expiresAt: input.now },
  });
  await recordAudit(tx, {
    organizationId: input.organizationId,
    actorAccountId: input.revokedByAccountId,
    action: "invitation.revoked",
    entityId: input.invitationId,
    before: { expiresAt: input.expiresAt.toISOString() },
    after: { expiresAt: input.now.toISOString() },
  });
}

/**
 * Revoke by expiring now, which accepting, delivering and issuing already
 * honor. The caller must authorize the administrator.
 */
export async function revokeInvitation(
  db: PrismaClient,
  input: RevocationInput,
): Promise<void> {
  // Read committed: after waiting for an acceptance, see what it committed.
  const options = { isolationLevel: "ReadCommitted" as const };
  await db.$transaction(async (tx) => {
    const rows = await tx.$queryRaw<
      { consumedAt: Date | null; expiresAt: Date }[]
    >`
      SELECT "consumedAt", "expiresAt" FROM "Invitation"
      WHERE id = ${input.invitationId}::uuid
        AND "organizationId" = ${input.organizationId}::uuid
      FOR UPDATE
    `;
    const invitation = rows[0];
    if (!invitation) throw new InvitationNotPending();
    if (invitation.consumedAt) throw new InvitationAlreadyAccepted();
    const [{ now }] = await tx.$queryRaw<
      { now: Date }[]
    >`SELECT clock_timestamp() AS now`;
    if (invitation.expiresAt <= now) throw new InvitationNotPending();
    await expireInvitation(tx, {
      ...input,
      expiresAt: invitation.expiresAt,
      now,
    });
  }, options);
}
