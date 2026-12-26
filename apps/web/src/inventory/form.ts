// What the inventory forms share. The browser checks only what helps the person
// find the field; the API's rules are the authority.
import { problems } from "@fireguard/shared";

export { problems };
export type { FieldErrors, FormReading, Typed } from "@fireguard/shared";

const MAX_NAME_LENGTH = 100;

export function nameProblem(name: string, missing?: string) {
  if (!name) return missing;
  const { length } = Array.from(name.normalize("NFC"));
  return length > MAX_NAME_LENGTH ? "Use hasta 100 caracteres." : undefined;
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
