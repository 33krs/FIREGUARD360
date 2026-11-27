import type { PrismaClient, UserRole } from "./generated/prisma/client";
import { digestInvitationToken } from "./invitation-token";

export class InvitationRejected extends Error {
  constructor() {
    super("Invitation failed");
  }
}

interface LockedInvitation {
  id: string;
  organizationId: string;
  emailCanonical: string;
  role: UserRole;
  expiresAt: Date;
  consumedAt: Date | null;
}

/** The caller must supply an account ID obtained from an authenticated session. */
export async function acceptInvitation(
  db: PrismaClient,
  token: string,
  authenticatedAccountId: string,
): Promise<void> {
  let tokenHash: string;
  try {
    tokenHash = digestInvitationToken(token);
  } catch {
    throw new InvitationRejected();
  }
  await db.$transaction(async (tx) => {
    const rows = await tx.$queryRaw<LockedInvitation[]>`
      SELECT id, "organizationId", "emailCanonical", role, "expiresAt", "consumedAt"
      FROM "Invitation" WHERE "tokenHash" = ${tokenHash} FOR UPDATE
    `;
    const invitation = rows[0];
    if (!invitation || invitation.consumedAt) throw new InvitationRejected();
    const [{ now }] = await tx.$queryRaw<
      { now: Date }[]
    >`SELECT clock_timestamp() AS now`;
    if (invitation.expiresAt <= now) throw new InvitationRejected();
    const account = await tx.account.findUnique({
      where: { id: authenticatedAccountId },
      select: { emailCanonical: true },
    });
    if (!account || account.emailCanonical !== invitation.emailCanonical)
      throw new InvitationRejected();
    const existing = await tx.user.findUnique({
      where: {
        organizationId_accountId: {
          organizationId: invitation.organizationId,
          accountId: authenticatedAccountId,
        },
      },
    });
    if (existing) throw new InvitationRejected();
    await tx.user.create({
      data: {
        organizationId: invitation.organizationId,
        accountId: authenticatedAccountId,
        role: invitation.role,
      },
    });
    await tx.invitation.update({
      where: { id: invitation.id },
      data: { consumedAt: now },
    });
  });
}
