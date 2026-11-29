import { readPublicUrl } from "./public-url";

/** Compare against configured origin, never proxy-supplied host headers. */
export function isTrustedLoginOrigin(
  origin: string | undefined,
  env: { APP_PUBLIC_URL?: string },
): boolean {
  const expected = new URL(readPublicUrl(env)).origin;
  return origin === expected;
}
