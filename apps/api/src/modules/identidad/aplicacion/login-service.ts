import { createHash } from "node:crypto";
import type { Prisma, PrismaClient } from "../../../generated/prisma/client";
import { normalizeEmail } from "../../../common/email";
import { isLocked, nextFailure } from "../dominio/login-lockout";
import { verifyPassword } from "../infraestructura/password";
import { recordAccess, recordAccessAfter } from "./access-log";
import { createSession } from "./session-service";

const DUMMY_HASH =
  "$argon2id$v=19$m=19456,t=2,p=1$AQEBAQEBAQEBAQEBAQEBAQ$aUXzGivoPCvcj2pkiAGHtFDW0gsvUJq609SG/LmNpH8";

/** How the failed logins of an email are counted, without keeping it. */
const identityOf = (canonicalEmail: string) =>
  createHash("sha256").update(canonicalEmail).digest("hex");

/** Forget the failed logins of an email being erased; says if it had any. */
export async function forgetLoginAttempts(
  tx: Prisma.TransactionClient,
  canonicalEmail: string,
): Promise<boolean> {
  const { count } = await tx.loginAttempt.deleteMany({
    where: { identityHash: identityOf(canonicalEmail) },
  });
  return count > 0;
}

/**
 * Checks a password under the lockout of its email and, when it is right, runs
 * onValid in the same transaction. Null means wrong credentials.
 */
async function withPassword(
  db: PrismaClient,
  email: string,
  password: string,
  onValid: (tx: Prisma.TransactionClient, accountId: string) => Promise<string>,
): Promise<string | null | "rate_limited"> {
  const canonicalEmail = normalizeEmail(email);
  const identityHash = identityOf(canonicalEmail);
  // Set by the failure that locks, to record it once the lock is committed.
  let locked: { accountId: string | null } | undefined;
  const result = await db.$transaction(async (tx) => {
    // Creates and locks the row in one statement: erasing an account deletes it,
    // which could happen between two.
    const attempts = await tx.$queryRaw<
      { failures: number; blockedUntil: Date | null }[]
    >`
      INSERT INTO "LoginAttempt" AS a ("identityHash") VALUES (${identityHash})
      ON CONFLICT ("identityHash") DO UPDATE SET "failures" = a."failures"
      RETURNING "failures", "blockedUntil"
    `;
    // Read the clock after acquiring the lock, not while waiting for it.
    const [{ now }] = await tx.$queryRaw<
      { now: Date }[]
    >`SELECT clock_timestamp() AS now`;
    const state = {
      failures: attempts[0].failures,
      blockedUntil: attempts[0].blockedUntil?.getTime() ?? null,
    };
    if (isLocked(state, now.getTime())) return "rate_limited";
    const rows = await tx.$queryRaw<
      { id: string; passwordHash: string | null }[]
    >`
      SELECT id, "passwordHash" FROM "Account" WHERE "emailCanonical" = ${canonicalEmail} FOR UPDATE
    `;
    const account = rows[0];
    const valid = await verifyPassword(
      account?.passwordHash ?? DUMMY_HASH,
      password,
    );
    if (!account || !account.passwordHash || !valid) {
      const [{ now: failedAt }] = await tx.$queryRaw<
        { now: Date }[]
      >`SELECT clock_timestamp() AS now`;
      const next = nextFailure(state, failedAt.getTime());
      await tx.$executeRaw`UPDATE "LoginAttempt" SET "failures" = ${next.failures}, "blockedUntil" = ${next.blockedUntil === null ? null : new Date(next.blockedUntil)} WHERE "identityHash" = ${identityHash}`;
      // Only the failure that locks: locked ones were refused above.
      if (next.blockedUntil !== null)
        locked = { accountId: account?.id ?? null };
      return null;
    }
    const result = await onValid(tx, account.id);
    await tx.$executeRaw`UPDATE "LoginAttempt" SET "failures" = 0, "blockedUntil" = NULL WHERE "identityHash" = ${identityHash}`;
    return result;
  });
  if (locked) await recordAccessAfter(db, "lockout", locked.accountId);
  return result;
}

/** Internal only; HTTP callers must translate the rate-limited result to 429. */
export function login(
  db: PrismaClient,
  email: string,
  password: string,
  forApp = false,
): Promise<string | null | "rate_limited"> {
  return withPassword(db, email, password, async (tx, accountId) => {
    const token = await createSession(tx, accountId, forApp);
    await recordAccess(tx, "login", accountId);
    return token;
  });
}

/** Like login, but only identifies the account: no session is created. */
export function checkPassword(
  db: PrismaClient,
  email: string,
  password: string,
): Promise<string | null | "rate_limited"> {
  return withPassword(db, email, password, async (_tx, accountId) => accountId);
}
