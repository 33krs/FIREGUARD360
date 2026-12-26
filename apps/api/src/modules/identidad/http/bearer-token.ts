/**
 * The token of an `Authorization: Bearer` header; null when the header is absent
 * or names another scheme. Whether the token is any good is not checked here.
 */
export function readBearerToken(header: unknown): string | null {
  if (typeof header !== "string") return null;
  return /^Bearer (.*)$/i.exec(header)?.[1] ?? null;
}

/**
 * Whether the request is the app's, once the guard let it in: the guard takes a
 * bearer token only when it is the app's. No browser sends one on its own, so
 * such a request has no origin to check.
 */
export const isFromApp = (authorization: unknown) =>
  readBearerToken(authorization) !== null;
