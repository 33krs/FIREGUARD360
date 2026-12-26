import type { PrismaClient } from "../../../generated/prisma/client";
import { recordAudits } from "../../auditoria";
import { systemClock, type Clock } from "../../../common/clock";
import {
  inOrganization,
  WAIT_LIMITS,
  type OrganizationTransaction,
} from "../../../common/organization-scope";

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
  clock: Clock = systemClock,
) {
  return inOrganization(
    db,
    organizationId,
    (tx) =>
      tx.invitation.findMany({
        where: { consumedAt: null, expiresAt: { gt: clock() } },
        select: { id: true, emailCanonical: true, role: true, expiresAt: true },
        orderBy: [{ expiresAt: "asc" }, { id: "asc" }],
      }),
    WAIT_LIMITS,
  );
}

/**
 * Expire invitations the caller has locked and found pending, and record who did
 * it. The number of statements does not grow with the number of invitations.
 */
export async function expireInvitations(
  tx: OrganizationTransaction,
  input: {
    organizationId: string;
    /** Null for a server operator. */
    revokedByAccountId: string | null;
    now: Date;
    invitations: { id: string; expiresAt: Date }[];
  },
): Promise<void> {
  const { organizationId, revokedByAccountId, now, invitations } = input;
  if (invitations.length === 0) return;
  await tx.invitation.updateMany({
    where: { organizationId, id: { in: invitations.map(({ id }) => id) } },
    data: { expiresAt: now },
  });
  await recordAudits(
    tx,
    invitations.map(({ id, expiresAt }) => ({
      organizationId,
      actorAccountId: revokedByAccountId,
      action: "invitation.revoked",
      entityId: id,
      before: { expiresAt: expiresAt.toISOString() },
      after: { expiresAt: now.toISOString() },
    })),
  );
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
  await inOrganization(
    db,
    input.organizationId,
    async (tx) => {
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
      await expireInvitations(tx, {
        organizationId: input.organizationId,
        revokedByAccountId: input.revokedByAccountId,
        now,
        invitations: [
          { id: input.invitationId, expiresAt: invitation.expiresAt },
        ],
      });
    },
    options,
  );
}
