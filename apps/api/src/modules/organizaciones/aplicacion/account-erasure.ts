import type { PrismaClient } from "../../../generated/prisma/client";
import { normalizeEmail } from "../../../common/email";
import { WAIT_LIMITS } from "../../../common/organization-scope";
import { forgetLoginAttempts } from "../../identidad";
import { ERASED_NAME } from "../dominio/person";
import { expireInvitations } from "./pending-invitations";

/** A membership still uses the account. */
export class AccountStillBelongs extends Error {
  constructor() {
    super("That account still belongs to an organization");
  }
}

/** No account, invitation or failed login keeps the email. */
export class NothingToErase extends Error {
  constructor() {
    super("Nothing keeps that email");
  }
}

/** What was erased: its identifiers find the email again in a restored backup. */
export interface Erasure {
  accountId: string | null;
  invitationIds: string[];
}

/** The erasure was sent to be committed and nothing confirmed it either way. */
export class ErasureUnconfirmed extends Error {
  constructor(
    readonly erased: Erasure,
    readonly reason: unknown,
  ) {
    super("Commit unconfirmed");
  }
}

interface KeptInvitation {
  id: string;
  organizationId: string;
  expiresAt: Date;
  consumedAt: Date | null;
}

/**
 * Erase an email for good: its account, with the password and the sessions, its
 * count of failed logins, and the email in the invitations, which stay as
 * history; the ones still pending are revoked. Refused while an organization
 * uses the account. Only a server operator may call this, connected as the owner
 * of the tables: it reaches every organization.
 */
export async function eraseAccount(
  db: PrismaClient,
  email: string,
): Promise<Erasure> {
  const emailCanonical = normalizeEmail(email);
  // Set once the work is done: a later failure no longer proves a rollback.
  let erased: Erasure | undefined;
  const transaction = db.$transaction(
    async (tx) => {
      // The order logging in takes its locks (attempts, then account), the
      // bootstrap (organization, then account) and accepting (invitation, then
      // account), so none of them deadlocks with this.
      const attempted = await forgetLoginAttempts(tx, emailCanonical);
      // Changing an invitation twice checks its organization again.
      await tx.$queryRaw`
        SELECT id FROM "Organization" WHERE id IN (
          SELECT "organizationId" FROM "Invitation"
          WHERE "emailCanonical" = ${emailCanonical}
        )
        ORDER BY id
        FOR KEY SHARE
      `;
      const invitations = await tx.$queryRaw<KeptInvitation[]>`
        SELECT id, "organizationId", "expiresAt", "consumedAt"
        FROM "Invitation"
        WHERE "emailCanonical" = ${emailCanonical}
        ORDER BY id
        FOR UPDATE
      `;
      const [account] = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM "Account"
        WHERE "emailCanonical" = ${emailCanonical}
        FOR UPDATE
      `;
      if (!account && invitations.length === 0 && !attempted)
        throw new NothingToErase();
      // The lock on the account holds back a new membership until the end.
      if (
        account &&
        (await tx.user.findFirst({
          where: { accountId: account.id },
          select: { id: true },
        }))
      )
        throw new AccountStillBelongs();
      const [{ now }] = await tx.$queryRaw<
        { now: Date }[]
      >`SELECT clock_timestamp() AS now`;
      const pending = invitations.filter(
        ({ consumedAt, expiresAt }) => !consumedAt && expiresAt > now,
      );
      for (const organizationId of new Set(
        pending.map((invitation) => invitation.organizationId),
      ))
        await expireInvitations(tx, {
          organizationId,
          revokedByAccountId: null,
          now,
          invitations: pending.filter(
            (invitation) => invitation.organizationId === organizationId,
          ),
        });
      const invitationIds = invitations.map(({ id }) => id);
      await tx.invitation.updateMany({
        where: { id: { in: invitationIds } },
        data: { emailCanonical: ERASED_NAME },
      });
      if (account) await tx.account.delete({ where: { id: account.id } });
      erased = { accountId: account?.id ?? null, invitationIds };
      return erased;
    },
    // Read committed: what is read after a lock sees what its holder committed.
    { isolationLevel: "ReadCommitted", ...WAIT_LIMITS },
  );
  try {
    return await transaction;
  } catch (error) {
    if (erased) throw new ErasureUnconfirmed(erased, error);
    throw error;
  }
}
