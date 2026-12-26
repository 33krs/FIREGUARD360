import { createHash, randomBytes } from "node:crypto";

/**
 * The app's tokens start with this, and it is hashed with them: taken off, or
 * put on another token, it names no session.
 */
const APP_PREFIX = "app.";

export const isAppToken = (token: string) => token.startsWith(APP_PREFIX);

/** Hash only canonical 256-bit session tokens using a dedicated domain. */
export function digestSessionToken(token: string): string {
  const secret = isAppToken(token) ? token.slice(APP_PREFIX.length) : token;
  if (
    !/^[A-Za-z0-9_-]{43}$/.test(secret) ||
    Buffer.from(secret, "base64url").toString("base64url") !== secret
  ) {
    throw new Error("Invalid session token");
  }
  return createHash("sha256")
    .update("fireguard:session:v1\0")
    .update(token)
    .digest("hex");
}

/** Generate an opaque bearer token; callers must protect and expire it. */
export function issueSessionToken(forApp = false): {
  token: string;
  tokenHash: string;
} {
  const secret = randomBytes(32).toString("base64url");
  const token = forApp ? `${APP_PREFIX}${secret}` : secret;
  return { token, tokenHash: digestSessionToken(token) };
}
