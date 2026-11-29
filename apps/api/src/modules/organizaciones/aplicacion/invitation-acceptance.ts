import type { PrismaClient, UserRole } from "../../../generated/prisma/client";
import { recordAudit } from "../../auditoria";
import { digestInvitationToken } from "../dominio/invitation-token";
import { checkPassword, hashPassword } from "../../identidad";
import {
  inOrganization,
  type OrganizationTransaction,
} from "../../../common/organization-scope";

const MIN_PASSWORD_LENGTH = 8;
const MAX_PASSWORD_LENGTH = 128;

export class InvitationRejected extends Error {
  constructor() {
    super("Invitation failed");
  }
}

export class PasswordRejected extends Error {
  constructor() {
    super(
      `Password must be between ${MIN_PASSWORD_LENGTH} and ${MAX_PASSWORD_LENGTH} characters`,
    );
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

function digestOrReject(token: string): string {
  try {
    return digestInvitationToken(token);
  } catch {
    throw new InvitationRejected();
  }
}

/**
 * The token alone says whose data to work in. Everything else is read again,
 * locked, inside that organization.
 */
async function organizationOfToken(
  db: PrismaClient,
  tokenHash: string,
): Promise<string> {
  // The only read of an invitation before its organization is known.
  const [{ organizationId }] = await db.$queryRaw<
    { organizationId: string | null }[]
  >`SELECT organization_of_invitation_token(${tokenHash}) AS "organizationId"`;
  if (!organizationId) throw new InvitationRejected();
  return organizationId;
}

/** Lock a pending invitation and check expiry against the database clock. */
async function lockPendingInvitation(
  tx: OrganizationTransaction,
  organizationId: string,
  tokenHash: string,
) {
  const rows = await tx.$queryRaw<LockedInvitation[]>`
    SELECT id, "organizationId", "emailCanonical", role, "expiresAt", "consumedAt"
    FROM "Invitation"
    WHERE "tokenHash" = ${tokenHash}
      AND "organizationId" = ${organizationId}::uuid
    FOR UPDATE
  `;
  const invitation = rows[0];
  if (!invitation || invitation.consumedAt) throw new InvitationRejected();
  const [{ now }] = await tx.$queryRaw<
    { now: Date }[]
  >`SELECT clock_timestamp() AS now`;
  if (invitation.expiresAt <= now) throw new InvitationRejected();
  return { invitation, now };
}

async function grantMembership(
  tx: OrganizationTransaction,
  invitation: LockedInvitation,
  accountId: string,
  now: Date,
): Promise<void> {
  await tx.user.create({
    data: {
      organizationId: invitation.organizationId,
      accountId,
      role: invitation.role,
    },
  });
  await tx.invitation.update({
    where: { id: invitation.id },
    data: { consumedAt: now },
  });
  await recordAudit(tx, {
    organizationId: invitation.organizationId,
    actorAccountId: accountId,
    action: "invitation.accepted",
    entityId: invitation.id,
    before: { consumedAt: null },
    after: { consumedAt: now.toISOString(), accountId, role: invitation.role },
  });
}

/**
 * Create an account for the invited email. Possession of the token is the proof
 * of email control, so existing accounts are never touched.
 */
export async function acceptInvitationAsNewAccount(
  db: PrismaClient,
  token: string,
  password: string,
): Promise<void> {
  const length = Array.from(password).length;
  if (length < MIN_PASSWORD_LENGTH || length > MAX_PASSWORD_LENGTH)
    throw new PasswordRejected();
  const tokenHash = digestOrReject(token);
  const organizationId = await organizationOfToken(db, tokenHash);
  // Reject unusable invitations before paying for the password hash.
  await inOrganization(db, organizationId, async (tx) => {
    const { invitation } = await lockPendingInvitation(
      tx,
      organizationId,
      tokenHash,
    );
    const existing = await tx.account.findUnique({
      where: { emailCanonical: invitation.emailCanonical },
      select: { id: true },
    });
    if (existing) throw new InvitationRejected();
  });
  const passwordHash = await hashPassword(password, MIN_PASSWORD_LENGTH);
  await inOrganization(db, organizationId, async (tx) => {
    const { invitation, now } = await lockPendingInvitation(
      tx,
      organizationId,
      tokenHash,
    );
    // A concurrent creation of the same email inserts nothing instead of failing.
    const [account] = await tx.account.createManyAndReturn({
      data: [{ emailCanonical: invitation.emailCanonical, passwordHash }],
      skipDuplicates: true,
      select: { id: true },
    });
    if (!account) throw new InvitationRejected();
    await grantMembership(tx, invitation, account.id, now);
  });
}

/**
 * Accept for the existing account of the invited email, proven by its password;
 * no session is created. The invitation is checked first, so passwords can only
 * be tried with a usable link.
 */
export async function acceptInvitationWithPassword(
  db: PrismaClient,
  token: string,
  password: string,
): Promise<"accepted" | "wrong_password" | "rate_limited"> {
  const tokenHash = digestOrReject(token);
  const organizationId = await organizationOfToken(db, tokenHash);
  const { invitation } = await inOrganization(db, organizationId, (tx) =>
    lockPendingInvitation(tx, organizationId, tokenHash),
  );
  const accountId = await checkPassword(
    db,
    invitation.emailCanonical,
    password,
  );
  if (accountId === null) return "wrong_password";
  if (accountId === "rate_limited") return "rate_limited";
  await acceptInvitation(db, token, accountId);
  return "accepted";
}

/** The caller must supply an account ID that proved who it is. */
export async function acceptInvitation(
  db: PrismaClient,
  token: string,
  authenticatedAccountId: string,
): Promise<void> {
  const tokenHash = digestOrReject(token);
  const organizationId = await organizationOfToken(db, tokenHash);
  await inOrganization(db, organizationId, async (tx) => {
    const { invitation, now } = await lockPendingInvitation(
      tx,
      organizationId,
      tokenHash,
    );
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
    await grantMembership(tx, invitation, authenticatedAccountId, now);
  });
}
