import { systemClock, type Clock } from "../../../common/clock";
import type { PrismaClient } from "../../../generated/prisma/client";
import { sessionIsValid } from "../dominio/session-lifetime";
import {
  digestSessionToken,
  issueSessionToken,
} from "../dominio/session-token";
import { recordAccessAfter } from "./access-log";

/** Caller must first authenticate the account; never expose this directly. */
export async function createSession(
  db: Pick<PrismaClient, "session">,
  accountId: string,
  forApp = false,
): Promise<string> {
  const { token, tokenHash } = issueSessionToken(forApp);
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

/**
 * End the session of this token and log that its account left. The token must
 * have the canonical form.
 */
export async function revokeSession(
  db: Pick<PrismaClient, "$queryRaw" | "accessEvent">,
  token: string,
): Promise<void> {
  const tokenHash = digestSessionToken(token);
  const [session] = await db.$queryRaw<{ accountId: string }[]>`
    DELETE FROM "Session" WHERE "tokenHash" = ${tokenHash}
    RETURNING "accountId"
  `;
  if (session) await recordAccessAfter(db, "logout", session.accountId);
}
