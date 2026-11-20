import type { PrismaClient } from "./generated/prisma/client";
import type { MailMessage, MailSender } from "./smtp-mailer";

/** Process one due invitation. Interrupted claims must be reconciled manually. */
export async function deliverInvitation(
  db: PrismaClient,
  cipher: { decrypt(payload: string, invitationId: string): string },
  mailer: MailSender,
  buildMessage: (email: string, token: string) => MailMessage,
  now: Date = new Date(),
): Promise<boolean> {
  const outbox = await db.$transaction(async (tx) => {
    const rows = await tx.$queryRaw<{ invitationId: string }[]>`
      SELECT o."invitationId" FROM "InvitationOutbox" o
      JOIN "Invitation" i ON i.id = o."invitationId"
      WHERE o."sentAt" IS NULL AND o."claimedAt" IS NULL AND o."nextAttemptAt" <= ${now}
        AND i."consumedAt" IS NULL AND i."expiresAt" > ${now}
      ORDER BY o."nextAttemptAt", o."invitationId"
      FOR UPDATE OF o SKIP LOCKED LIMIT 1
    `;
    if (!rows.length) return null;
    const row = await tx.invitationOutbox.findUniqueOrThrow({
      where: { invitationId: rows[0].invitationId },
      include: { invitation: true },
    });
    await tx.invitationOutbox.update({
      where: { invitationId: row.invitationId },
      data: { claimedAt: now },
    });
    return row;
  });
  if (!outbox) return false;
  try {
    const token = cipher.decrypt(outbox.encryptedToken, outbox.invitationId);
    await mailer.send(buildMessage(outbox.invitation.emailCanonical, token));
  } catch {
    const delay = Math.min(
      60 * 60_000,
      60_000 * 2 ** Math.min(outbox.attempts, 6),
    );
    await db.invitationOutbox.update({
      where: { invitationId: outbox.invitationId },
      data: {
        claimedAt: null,
        attempts: { increment: 1 },
        nextAttemptAt: new Date(now.getTime() + delay),
      },
    });
    return true;
  }
  await db.invitationOutbox.update({
    where: { invitationId: outbox.invitationId },
    data: { attempts: { increment: 1 }, sentAt: now, claimedAt: null },
  });
  return true;
}
