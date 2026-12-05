import { randomUUID } from "node:crypto";
import type { PrismaClient, UserRole } from "../../../generated/prisma/client";
import { assertStillAdministrator } from "./administrator";
import { recordAudit } from "../../auditoria";
import { systemClock, type Clock } from "../../../common/clock";
import { normalizeEmail } from "../../../common/email";
import { issueInvitationToken } from "../dominio/invitation-token";
import {
  inOrganization,
  type OrganizationTransaction,
  WAIT_LIMITS,
} from "../../../common/organization-scope";

/** Caps the mail one organization can cause in any 24 hours. */
const INVITATIONS_PER_DAY = 50;

interface InvitationInput {
  organizationId: string;
  email: string;
  role: UserRole;
  /** The inviting administrator, taken from their authenticated session. */
  invitedByAccountId: string;
}

/** The organization already has what this invitation would create. */
export class InvitationConflict extends Error {}

/** The organization already queued as many invitations as it may for now. */
export class InvitationLimitReached extends Error {
  constructor() {
    super("Invitation limit reached");
  }
}

/** Queue an invitation; the caller must authorize the administrator and validate the recipient. */
export async function queueInvitation(
  db: PrismaClient,
  cipher: { encrypt(token: string, invitationId: string): string },
  input: InvitationInput,
  clock: Clock = systemClock,
): Promise<void> {
  const email = normalizeEmail(input.email);
  if (!email || !input.invitedByAccountId) throw new Error("Invitation failed");
  // Read committed, whatever the server defaults to: each check made after the
  // lock must see what the previous holder committed. An import holds the lock
  // for several seconds, so waiting for it asks for more than Prisma's limits.
  const options = { isolationLevel: "ReadCommitted" as const, ...WAIT_LIMITS };
  await inOrganization(
    db,
    input.organizationId,
    async (tx) => {
      const organizations = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM "Organization" WHERE id = ${input.organizationId}::uuid FOR UPDATE
    `;
      if (organizations.length !== 1) throw new Error("Invitation failed");
      await assertStillAdministrator(
        tx,
        input.organizationId,
        input.invitedByAccountId,
      );
      await queueLockedInvitation(
        tx,
        cipher,
        {
          organizationId: input.organizationId,
          email,
          role: input.role,
          actorAccountId: input.invitedByAccountId,
        },
        clock,
      );
    },
    options,
  );
}

/**
 * Write an invitation, its delivery and its audit record. The caller must hold
 * the organization's row lock (or have just created it), have authorized the
 * actor and pass a normalized email.
 */
export async function queueLockedInvitation(
  tx: OrganizationTransaction,
  cipher: { encrypt(token: string, invitationId: string): string },
  input: {
    organizationId: string;
    email: string;
    role: UserRole;
    /** Null for a server operator. */
    actorAccountId: string | null;
  },
  clock: Clock,
): Promise<void> {
  const { organizationId, email, role } = input;
  // Acceptance refuses members, so this invitation could never be used.
  // Two reads: an organization transaction does not follow relations.
  const account = await tx.account.findUnique({
    where: { emailCanonical: email },
    select: { id: true },
  });
  const member =
    account &&
    (await tx.user.findFirst({
      where: { organizationId, accountId: account.id },
      select: { id: true },
    }));
  if (member)
    throw new InvitationConflict("That email already belongs to a member");
  const active = await tx.invitation.findFirst({
    where: {
      organizationId,
      emailCanonical: email,
      consumedAt: null,
      expiresAt: { gt: clock() },
    },
  });
  if (active) throw new InvitationConflict("An invitation is already pending");
  // Counted in the audit log: it keeps database time and cannot be edited.
  // The organization lock makes this count and the insert a single step.
  const [{ queued, now }] = await tx.$queryRaw<{ queued: number; now: Date }[]>`
    SELECT count(*)::int AS queued, statement_timestamp() AS now
    FROM "AuditEvent"
    WHERE "organizationId" = ${organizationId}::uuid
      AND action = 'invitation.issued'
      AND "createdAt" > statement_timestamp() - interval '24 hours'
  `;
  if (queued >= INVITATIONS_PER_DAY) throw new InvitationLimitReached();
  const id = randomUUID();
  const token = issueInvitationToken(clock());
  const encryptedToken = cipher.encrypt(token.token, id);
  await tx.invitation.create({
    data: {
      id,
      organizationId,
      emailCanonical: email,
      role,
      tokenHash: token.tokenHash,
      expiresAt: token.expiresAt,
    },
  });
  await tx.invitationOutbox.create({
    // Delivery compares with database time, so the first attempt uses it.
    data: { invitationId: id, encryptedToken, nextAttemptAt: now },
  });
  await recordAudit(tx, {
    organizationId,
    actorAccountId: input.actorAccountId,
    action: "invitation.issued",
    entityId: id,
    after: { role, expiresAt: token.expiresAt.toISOString() },
  });
}
