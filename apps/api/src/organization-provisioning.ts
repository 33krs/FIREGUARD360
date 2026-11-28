import { recordAudit } from "./audit";
import { isInvitableEmail, normalizeEmail } from "./email";
import type { PrismaClient } from "./generated/prisma/client";
import { queueLockedInvitation } from "./invitation-outbox";

const MAX_NAME_LENGTH = 100;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Cipher = { encrypt(token: string, invitationId: string): string };

/** The operator's input cannot be used; the message says why. */
export class ProvisioningRejected extends Error {}

/** One line of 1 to 100 characters: it goes into the invitation's subject. */
export function organizationName(raw: string): string {
  const name = raw.trim();
  const length = Array.from(name).length;
  if (
    length < 1 ||
    length > MAX_NAME_LENGTH ||
    /[\p{Cc}\p{Zl}\p{Zp}]/u.test(name)
  )
    throw new ProvisioningRejected("Invalid organization name.");
  return name;
}

function invitableEmail(raw: string): string {
  if (!isInvitableEmail(raw)) throw new ProvisioningRejected("Invalid email.");
  return normalizeEmail(raw);
}

// Read committed, so each check after the lock sees what an earlier holder committed.
const options = { isolationLevel: "ReadCommitted" as const };

/**
 * Create an organization and invite its first administrator, all or nothing.
 * Only a server operator may call this: there is no route for it.
 */
export async function createOrganization(
  db: PrismaClient,
  cipher: Cipher,
  input: { name: string; email: string },
): Promise<string> {
  const name = organizationName(input.name);
  const email = invitableEmail(input.email);
  return db.$transaction(async (tx) => {
    // Nobody else can see this row until the transaction commits.
    const { id } = await tx.organization.create({ data: { name } });
    await recordAudit(tx, {
      organizationId: id,
      actorAccountId: null,
      action: "organization.created",
      entityId: id,
    });
    await queueLockedInvitation(tx, cipher, {
      organizationId: id,
      email,
      role: "Administrador",
      actorAccountId: null,
    });
    return id;
  }, options);
}

/**
 * Invite the first administrator of an existing organization: only while it has
 * none and no invitation for one is pending. Only a server operator may call it.
 */
export async function inviteFirstAdministrator(
  db: PrismaClient,
  cipher: Cipher,
  input: { organizationId: string; email: string },
): Promise<void> {
  const email = invitableEmail(input.email);
  const { organizationId } = input;
  const missing = new ProvisioningRejected("The organization does not exist.");
  if (!UUID.test(organizationId)) throw missing;
  await db.$transaction(async (tx) => {
    const organizations = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM "Organization" WHERE id = ${organizationId}::uuid FOR UPDATE
    `;
    if (organizations.length !== 1) throw missing;
    const administrator = await tx.user.findFirst({
      where: { organizationId, role: "Administrador" },
      select: { id: true },
    });
    if (administrator)
      throw new ProvisioningRejected(
        "The organization already has an administrator.",
      );
    const pending = await tx.invitation.findFirst({
      where: {
        organizationId,
        role: "Administrador",
        consumedAt: null,
        expiresAt: { gt: new Date() },
      },
      select: { id: true },
    });
    if (pending)
      throw new ProvisioningRejected(
        "An administrator invitation is still pending.",
      );
    await queueLockedInvitation(tx, cipher, {
      organizationId,
      email,
      role: "Administrador",
      actorAccountId: null,
    });
  }, options);
}
