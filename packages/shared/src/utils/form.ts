import type { FieldErrors } from "../types/form.ts";

/** Only the fields with something wrong. */
export function problems(found: Record<string, string | undefined>) {
  const errors: FieldErrors = {};
  for (const [field, message] of Object.entries(found))
    if (message) errors[field] = message;
  return errors;
}
