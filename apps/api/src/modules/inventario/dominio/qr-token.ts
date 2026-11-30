import { randomBytes } from "node:crypto";

/**
 * 16 bytes in base64url without padding. 22 characters hold 132 bits, so the
 * last one has four that are always zero: only A, Q, g and w can end a token.
 */
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{21}[AQgw]$/;

/**
 * A new token for the QR of an asset: 128 random bits. It is stored as it is,
 * because it grants no access by itself and the label is printed again.
 */
export function issueQrToken(): string {
  return randomBytes(16).toString("base64url");
}

/** The token when it is written in its one canonical form, otherwise null. */
export function readQrToken(raw: unknown): string | null {
  return typeof raw === "string" && TOKEN_PATTERN.test(raw) ? raw : null;
}
