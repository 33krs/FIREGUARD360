import { systemClock, type Clock } from "../../../common/clock";
import type { PrismaClient } from "../../../generated/prisma/client";
import { sessionIsValid } from "../dominio/session-lifetime";
import {
  digestSessionToken,
  issueSessionToken,
} from "../dominio/session-token";

/** Caller must first authenticate the account; never expose this directly. */
export async function createSession(
  db: Pick<PrismaClient, "session">,
  accountId: string,
): Promise<string> {
  const { token, tokenHash } = issueSessionToken();
  await db.session.create({ data: { accountId, tokenHash } });
  return token;
}

/** Validate and update activity atomically; invalid bearer tokens fail closed. */
export async function authenticateSession(
  db: PrismaClient,
  token: string,
  clock: Clock = systemClock,
): Promise<string | null> {
  let tokenHash: string;
  try {
    tokenHash = digestSessionToken(token);
  } catch {
    return null;
  }
  return db.$transaction(async (tx) => {
    const rows = await tx.$queryRaw<
      { id: string; accountId: string; createdAt: Date; lastActiveAt: Date }[]
    >`
      SELECT id, "accountId", "createdAt", "lastActiveAt"
      FROM "Session" WHERE "tokenHash" = ${tokenHash} FOR UPDATE
    `;
    const session = rows[0];
    const now = clock();
    if (
      !session ||
      !sessionIsValid(session.createdAt, session.lastActiveAt, now)
    )
      return null;
    await tx.session.update({
      where: { id: session.id },
      data: { lastActiveAt: now },
    });
    return session.accountId;
  });
}

/** End the session of this token. The token must have the canonical form. */
export async function revokeSession(
  db: Pick<PrismaClient, "session">,
  token: string,
): Promise<void> {
  await db.session.deleteMany({
    where: { tokenHash: digestSessionToken(token) },
  });
}
