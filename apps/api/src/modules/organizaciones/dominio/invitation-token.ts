import { createHash, randomBytes } from "node:crypto";

const INVITATION_LIFETIME_MS = 24 * 60 * 60 * 1000;
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

interface InvitationToken {
  token: string;
  tokenHash: string;
  expiresAt: Date;
}

/** Hash a canonical token for lookup without persisting the bearer secret. */
export function digestInvitationToken(token: string): string {
  if (
    !TOKEN_PATTERN.test(token) ||
    Buffer.from(token, "base64url").toString("base64url") !== token
  ) {
    throw new Error("Invalid invitation token");
  }
  return createHash("sha256").update(token, "utf8").digest("hex");
}

/**
 * Generate a bearer token that expires a day after `now`; callers must protect
 * the raw token and enforce expiry.
 */
export function issueInvitationToken(now: Date): InvitationToken {
  const token = randomBytes(32).toString("base64url");
  return {
    token,
    tokenHash: digestInvitationToken(token),
    expiresAt: new Date(now.getTime() + INVITATION_LIFETIME_MS),
  };
}
