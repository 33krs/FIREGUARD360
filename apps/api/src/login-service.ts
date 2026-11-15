import type { PrismaClient } from "./generated/prisma/client";
import { normalizeEmail } from "./email";
import { verifyPassword } from "./password";
import { createSession } from "./session-service";

// A non-secret fixed hash keeps missing-account failures on the Argon2 path.
const DUMMY_HASH =
  "$argon2id$v=19$m=19456,t=2,p=1$AQEBAQEBAQEBAQEBAQEBAQ$aUXzGivoPCvcj2pkiAGHtFDW0gsvUJq609SG/LmNpH8";

/** Internal only: callers must enforce rate limiting before exposing login. */
export async function login(
  db: PrismaClient,
  email: string,
  password: string,
): Promise<string | null> {
  const canonicalEmail = normalizeEmail(email);
  return db.$transaction(async (tx) => {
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
    if (!account || !account.passwordHash || !valid) return null;
    return createSession(tx, account.id);
  });
}
