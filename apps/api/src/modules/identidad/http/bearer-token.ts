/**
 * The token of an `Authorization: Bearer` header; null when the header is absent
 * or names another scheme. Whether the token is any good is not checked here.
 */
export function readBearerToken(header: unknown): string | null {
  if (typeof header !== "string") return null;
  return /^Bearer (.*)$/i.exec(header)?.[1] ?? null;
}
