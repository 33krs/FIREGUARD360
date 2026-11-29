export const SESSION_COOKIE = "session";

/** Set and clear with the same attributes, so the browser replaces the cookie. */
export const SESSION_COOKIE_OPTIONS = {
  httpOnly: true,
  secure: true,
  sameSite: "lax",
  path: "/",
} as const;

/** The session token of a Cookie header; null if it is absent or repeated. */
export function readSessionToken(header: unknown): string | null {
  if (typeof header !== "string") return null;
  const sessions = header
    .split(";")
    .map((part) => part.trim())
    .filter((part) => part.split("=", 1)[0].trim() === SESSION_COOKIE);
  const prefix = `${SESSION_COOKIE}=`;
  if (sessions.length !== 1 || !sessions[0].startsWith(prefix)) return null;
  return sessions[0].slice(prefix.length);
}
