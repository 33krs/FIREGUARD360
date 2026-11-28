/** Normalize an email identity consistently before storing or looking it up. */
export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

const MAX_EMAIL_LENGTH = 254;

/** Reject what the mail sender would never be able to send. */
export function isInvitableEmail(email: unknown): email is string {
  if (typeof email !== "string") return false;
  const normalized = normalizeEmail(email);
  return normalized.length <= MAX_EMAIL_LENGTH && isMailbox(normalized);
}

/** One bare ASCII mailbox: no list, display name or header text. */
export function isMailbox(value: string): boolean {
  return /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9.-]+$/.test(value);
}
