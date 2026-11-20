import { createHash } from "node:crypto";
import type { PrismaClient } from "./generated/prisma/client";
import { normalizeEmail } from "./email";
import { isLocked, nextFailure } from "./login-lockout";
import { verifyPassword } from "./password";
import { createSession } from "./session-service";

const DUMMY_HASH =
  "$argon2id$v=19$m=19456,t=2,p=1$AQEBAQEBAQEBAQEBAQEBAQ$aUXzGivoPCvcj2pkiAGHtFDW0gsvUJq609SG/LmNpH8";

/** Internal only; HTTP callers must translate the rate-limited result to 429. */
export async function login(
  db: PrismaClient,
  email: string,
  password: string,
): Promise<string | null | "rate_limited"> {
  const canonicalEmail = normalizeEmail(email);
  const identityHash = createHash("sha256")
    .update(canonicalEmail)
    .digest("hex");
  return db.$transaction(async (tx) => {
    await tx.$executeRaw`
      INSERT INTO "LoginAttempt" ("identityHash") VALUES (${identityHash})
      ON CONFLICT ("identityHash") DO NOTHING
    `;
    const attempts = await tx.$queryRaw<
      { failures: number; blockedUntil: Date | null }[]
    >`SELECT "failures", "blockedUntil" FROM "LoginAttempt" WHERE "identityHash" = ${identityHash} FOR UPDATE`;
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
      return null;
    }
    const token = await createSession(tx, account.id);
    await tx.$executeRaw`UPDATE "LoginAttempt" SET "failures" = 0, "blockedUntil" = NULL WHERE "identityHash" = ${identityHash}`;
    return token;
  });
}
