// What the inventory forms share. The browser checks only what helps the person
// find the field; the API's rules are the authority.

/** What is wrong with what was typed, by the name of the field. */
export type FieldErrors = Record<string, string>;

export interface FormReading {
  errors: FieldErrors;
  /** What to send: every value of a new record, only what changed otherwise. */
  body: Record<string, unknown>;
}

/** The text of a field, as typed. */
export type Typed = (field: string) => string;

const MAX_NAME_LENGTH = 100;

export function nameProblem(name: string, missing?: string) {
  if (!name) return missing;
  const { length } = Array.from(name.normalize("NFC"));
  return length > MAX_NAME_LENGTH ? "Use hasta 100 caracteres." : undefined;
}

/** Only the fields with something wrong. */
export function problems(found: Record<string, string | undefined>) {
  const errors: FieldErrors = {};
  for (const [field, message] of Object.entries(found))
    if (message) errors[field] = message;
  return errors;
}

/** What differs from the record being edited, or everything for a new one. */
export function changesOf(
  before: object | undefined,
  after: Record<string, unknown>,
) {
  if (!before) return after;
  const current = new Map(Object.entries(before));
  return Object.fromEntries(
    Object.entries(after).filter(
      ([field, value]) => current.get(field) !== value,
    ),
  );
}
