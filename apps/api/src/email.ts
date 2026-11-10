/** Normalize an email identity consistently before storing or looking it up. */
export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}
