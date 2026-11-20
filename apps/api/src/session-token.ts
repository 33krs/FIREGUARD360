import { createHash, randomBytes } from "node:crypto";

/** Hash only canonical 256-bit session tokens using a dedicated domain. */
export function digestSessionToken(token: string): string {
  if (
    !/^[A-Za-z0-9_-]{43}$/.test(token) ||
    Buffer.from(token, "base64url").toString("base64url") !== token
  ) {
    throw new Error("Invalid session token");
  }
  return createHash("sha256")
    .update("fireguard:session:v1\0")
    .update(token)
    .digest("hex");
}

/** Generate an opaque bearer token; callers must protect and expire it. */
export function issueSessionToken(): { token: string; tokenHash: string } {
  const token = randomBytes(32).toString("base64url");
  return { token, tokenHash: digestSessionToken(token) };
}
