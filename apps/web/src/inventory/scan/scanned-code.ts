// What a code read by the camera may lead to. Anyone can print a code, so only
// the exact address this application puts in its own ones is followed.
import { QR_TOKEN } from "../qr-token.ts";

/** The address within the application, or nothing for any other text. */
export function scannedAddress(
  text: string,
  origin: string,
): string | undefined {
  const start = `${origin}/q/`;
  return text.startsWith(start) && QR_TOKEN.test(text.slice(start.length))
    ? text.slice(origin.length)
    : undefined;
}
