import type { PrismaClient, UserRole } from "../../../generated/prisma/client";
import {
  enterOrganization,
  inOrganization,
  type OrganizationTransaction,
  WAIT_LIMITS,
} from "../../../common/organization-scope";
import type { MailMessage, MailSender } from "../infraestructura/smtp-mailer";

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

interface ClaimedRow {
  encryptedToken: string;
  attempts: number;
  emailCanonical: string;
  role: UserRole;
  expiresAt: Date;
  organizationName: string;
}

// Whatever the database defaults to: concurrent senders must not fail to claim.
const OPTIONS = { isolationLevel: "ReadCommitted" as const };

/**
 * Take one due invitation and mark it as being sent. The database function is
 * the only read across organizations: it says which one to enter to read the
 * rest. One transaction, so a failed read leaves the delivery unclaimed.
 */
function claimDueInvitation(db: PrismaClient) {
  return db.$transaction(async (tx) => {
    const [claim] = await tx.$queryRaw<
      { invitationId: string; organizationId: string; claimedAt: Date }[]
    >`SELECT * FROM claim_due_invitation()`;
    if (!claim) return null;
    const { invitationId, organizationId } = claim;
    await enterOrganization(tx, organizationId);
    const [row] = await tx.$queryRaw<ClaimedRow[]>`
      SELECT o."encryptedToken", o.attempts, i."emailCanonical", i.role,
        i."expiresAt", g.name AS "organizationName"
      FROM "InvitationOutbox" o
      JOIN "Invitation" i ON i.id = o."invitationId"
      JOIN "Organization" g ON g.id = i."organizationId"
      WHERE o."invitationId" = ${invitationId}::uuid
    `;
    if (!row) throw new Error("Claimed invitation not found");
    return { ...row, ...claim };
  }, OPTIONS);
}

/** How long a failed send waits: a minute, doubling, up to an hour. */
export const retryDelayMs = (attempts: number): number =>
  Math.min(60 * 60_000, 60_000 * 2 ** Math.min(attempts, 6));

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
  const { invitationId, organizationId, claimedAt } = claimed;
  // The result is written inside the invitation's organization. It waits for a
  // busy database: an unrecorded send goes out again.
  const record = (
    work: (
      outbox: OrganizationTransaction["invitationOutbox"],
    ) => Promise<unknown>,
  ) =>
    inOrganization(db, organizationId, (tx) => work(tx.invitationOutbox), {
      ...OPTIONS,
      ...WAIT_LIMITS,
    });
  let token: string | undefined;
  try {
    token = cipher.decrypt(claimed.encryptedToken, invitationId);
    await mailer.send(
      buildMessage({
        email: claimed.emailCanonical,
        token,
        role: claimed.role,
        organizationName: claimed.organizationName,
        expiresAt: claimed.expiresAt,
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
    const delay = retryDelayMs(claimed.attempts);
    // Only while the claim is still this one: a slow send may have been retried.
    await record((outbox) =>
      outbox.updateMany({
        where: { invitationId, claimedAt, sentAt: null },
        data: {
          claimedAt: null,
          attempts: { increment: 1 },
          nextAttemptAt: new Date(claimedAt.getTime() + delay),
        },
      }),
    );
    return true;
  }
  await record((outbox) =>
    outbox.update({
      where: { invitationId },
      data: { attempts: { increment: 1 }, sentAt: claimedAt, claimedAt: null },
    }),
  );
  return true;
}
