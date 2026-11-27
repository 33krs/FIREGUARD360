/** Normalize an email identity consistently before storing or looking it up. */
export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

/** One bare ASCII mailbox: no list, display name or header text. */
export function isMailbox(value: string): boolean {
  return /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9.-]+$/.test(value);
}
