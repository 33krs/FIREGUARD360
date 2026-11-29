import { randomUUID } from "node:crypto";
import { recordAudit } from "../../auditoria";
import { systemClock, type Clock } from "../../../common/clock";
import { isInvitableEmail, normalizeEmail } from "../../../common/email";
import type { Prisma, PrismaClient } from "../../../generated/prisma/client";
import { queueLockedInvitation } from "./invitation-outbox";

const MAX_NAME_LENGTH = 100;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Cipher = { encrypt(token: string, invitationId: string): string };

/**
 * What a new organization starts with, written in the transaction that creates
 * it. The caller provides it, so this module does not depend on the modules
 * that own that data.
 */
export type OrganizationSeed = (
  tx: Prisma.TransactionClient,
  organizationId: string,
) => Promise<void>;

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

/** The email as it will be stored. */
export function invitableEmail(raw: string): string {
  if (!isInvitableEmail(raw)) throw new ProvisioningRejected("Invalid email.");
  return normalizeEmail(raw);
}

/** The change was sent to be committed and nothing confirmed it either way. */
export class CommitUnconfirmed extends Error {
  constructor(
    readonly organizationId: string,
    readonly reason: unknown,
  ) {
    super("Commit unconfirmed");
  }
}

/**
 * Run `work` in a transaction. Until it finishes, a failure means a rollback;
 * after that, an error no longer proves one.
 */
async function commit(
  db: PrismaClient,
  organizationId: string,
  work: (tx: Prisma.TransactionClient) => Promise<void>,
): Promise<void> {
  let sent = false;
  try {
    await db.$transaction(
      async (tx) => {
        await work(tx);
        sent = true;
      },
      // So each check after the lock sees what an earlier holder committed.
      { isolationLevel: "ReadCommitted" },
    );
  } catch (error) {
    if (sent) throw new CommitUnconfirmed(organizationId, error);
    throw error;
  }
}

/**
 * Create an organization, give it its starting data and invite its first
 * administrator, all or nothing. Only a server operator may call this: there is
 * no route for it.
 */
export async function createOrganization(
  db: PrismaClient,
  cipher: Cipher,
  input: { name: string; email: string },
  seed: OrganizationSeed,
  clock: Clock = systemClock,
): Promise<string> {
  const name = organizationName(input.name);
  const email = invitableEmail(input.email);
  // Chosen here, so it can be reported even if the commit is never confirmed.
  const id = randomUUID();
  await commit(db, id, async (tx) => {
    // Nobody else can see this row until the transaction commits.
    await tx.organization.create({ data: { id, name } });
    await seed(tx, id);
    await recordAudit(tx, {
      organizationId: id,
      actorAccountId: null,
      action: "organization.created",
      entityId: id,
    });
    await queueLockedInvitation(
      tx,
      cipher,
      {
        organizationId: id,
        email,
        role: "Administrador",
        actorAccountId: null,
      },
      clock,
    );
  });
  return id;
}

/**
 * Invite the first administrator of an existing organization: only while it has
 * none and no invitation for one is pending. Only a server operator may call it.
 */
export async function inviteFirstAdministrator(
  db: PrismaClient,
  cipher: Cipher,
  input: { organizationId: string; email: string },
  clock: Clock = systemClock,
): Promise<void> {
  const email = invitableEmail(input.email);
  const { organizationId } = input;
  const missing = new ProvisioningRejected("The organization does not exist.");
  if (!UUID.test(organizationId)) throw missing;
  await commit(db, organizationId, async (tx) => {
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
        expiresAt: { gt: clock() },
      },
      select: { id: true },
    });
    if (pending)
      throw new ProvisioningRejected(
        "An administrator invitation is still pending.",
      );
    await queueLockedInvitation(
      tx,
      cipher,
      {
        organizationId,
        email,
        role: "Administrador",
        actorAccountId: null,
      },
      clock,
    );
  });
}
