import type { PrismaClient, UserRole } from "./generated/prisma/client";
import type { MailMessage, MailSender } from "./smtp-mailer";

/** What the invitation email is written from. */
export interface DueInvitation {
  email: string;
  token: string;
  role: UserRole;
  organizationName: string;
  expiresAt: Date;
}

/** Identifies a failed send without naming the recipient or the token. */
export interface DeliveryFailure {
  invitationId: string;
  reason: string;
}

/**
 * Take one due invitation and mark it as being sent. The database clock is read
 * inside the query, so a revocation it can see is always in its past. A claim
 * older than five minutes belongs to a send that was interrupted.
 */
function claimDueInvitation(db: PrismaClient) {
  const options = { isolationLevel: "ReadCommitted" as const };
  return db.$transaction(async (tx) => {
    const rows = await tx.$queryRaw<{ invitationId: string; now: Date }[]>`
      SELECT o."invitationId", clock_timestamp() AS now
      FROM "InvitationOutbox" o
      JOIN "Invitation" i ON i.id = o."invitationId"
      WHERE o."sentAt" IS NULL
        AND (o."claimedAt" IS NULL
          OR o."claimedAt" <= clock_timestamp() - interval '5 minutes')
        AND o."nextAttemptAt" <= clock_timestamp()
        AND i."consumedAt" IS NULL AND i."expiresAt" > clock_timestamp()
      ORDER BY o."nextAttemptAt", o."invitationId"
      FOR UPDATE OF o SKIP LOCKED LIMIT 1
    `;
    if (!rows.length) return null;
    const [{ invitationId, now }] = rows;
    const row = await tx.invitationOutbox.findUniqueOrThrow({
      where: { invitationId },
      include: { invitation: { include: { organization: true } } },
    });
    await tx.invitationOutbox.update({
      where: { invitationId },
      data: { claimedAt: now },
    });
    return { ...row, claimedAt: now };
  }, options);
}

/** Send one due invitation. False when none is due. */
export async function deliverInvitation(
  db: PrismaClient,
  cipher: { decrypt(payload: string, invitationId: string): string },
  mailer: MailSender,
  buildMessage: (invitation: DueInvitation) => MailMessage,
  onFailure: (failure: DeliveryFailure) => void,
): Promise<boolean> {
  const claimed = await claimDueInvitation(db);
  if (!claimed) return false;
  const { invitationId, claimedAt, invitation } = claimed;
  let token: string | undefined;
  try {
    token = cipher.decrypt(claimed.encryptedToken, invitationId);
    await mailer.send(
      buildMessage({
        email: invitation.emailCanonical,
        token,
        role: invitation.role,
        organizationName: invitation.organization.name,
        expiresAt: invitation.expiresAt,
      }),
    );
  } catch (error) {
    const reason = (error as { reason?: unknown } | undefined)?.reason;
    onFailure({
      invitationId,
      reason:
        token === undefined
          ? "the stored token could not be decrypted"
          : typeof reason === "string"
            ? reason
            : "sending failed",
    });
    const delay = Math.min(
      60 * 60_000,
      60_000 * 2 ** Math.min(claimed.attempts, 6),
    );
    // Only while the claim is still this one: a slow send may have been retried.
    await db.invitationOutbox.updateMany({
      where: { invitationId, claimedAt, sentAt: null },
      data: {
        claimedAt: null,
        attempts: { increment: 1 },
        nextAttemptAt: new Date(claimedAt.getTime() + delay),
      },
    });
    return true;
  }
  await db.invitationOutbox.update({
    where: { invitationId },
    data: { attempts: { increment: 1 }, sentAt: claimedAt, claimedAt: null },
  });
  return true;
}
