import { randomUUID } from "node:crypto";
import type { PrismaClient, UserRole } from "./generated/prisma/client";
import { recordAudit } from "./audit";
import { normalizeEmail } from "./email";
import { issueInvitationToken } from "./invitation-token";

interface InvitationInput {
  organizationId: string;
  email: string;
  role: UserRole;
  /** The inviting administrator, taken from their authenticated session. */
  invitedByAccountId: string;
}

/** The organization already has what this invitation would create. */
export class InvitationConflict extends Error {}

/** Queue an invitation; the caller must authorize the administrator and validate the recipient. */
export async function queueInvitation(
  db: PrismaClient,
  cipher: { encrypt(token: string, invitationId: string): string },
  input: InvitationInput,
): Promise<void> {
  const email = normalizeEmail(input.email);
  if (!email || !input.invitedByAccountId) throw new Error("Invitation failed");
  await db.$transaction(async (tx) => {
    const organizations = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM "Organization" WHERE id = ${input.organizationId}::uuid FOR UPDATE
    `;
    if (organizations.length !== 1) throw new Error("Invitation failed");
    // Acceptance refuses members, so this invitation could never be used.
    const member = await tx.user.findFirst({
      where: {
        organizationId: input.organizationId,
        account: { emailCanonical: email },
      },
      select: { id: true },
    });
    if (member)
      throw new InvitationConflict("That email already belongs to a member");
    const active = await tx.invitation.findFirst({
      where: {
        organizationId: input.organizationId,
        emailCanonical: email,
        consumedAt: null,
        expiresAt: { gt: new Date() },
      },
    });
    if (active)
      throw new InvitationConflict("An invitation is already pending");
    const id = randomUUID();
    const token = issueInvitationToken();
    const encryptedToken = cipher.encrypt(token.token, id);
    await tx.invitation.create({
      data: {
        id,
        organizationId: input.organizationId,
        emailCanonical: email,
        role: input.role,
        tokenHash: token.tokenHash,
        expiresAt: token.expiresAt,
        outbox: { create: { encryptedToken } },
      },
    });
    await recordAudit(tx, {
      organizationId: input.organizationId,
      actorAccountId: input.invitedByAccountId,
      action: "invitation.issued",
      entityId: id,
      after: { role: input.role, expiresAt: token.expiresAt.toISOString() },
    });
  });
}
