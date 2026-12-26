/** What is wrong with what was typed, by the name of the field. */
export type FieldErrors = Record<string, string>;

export interface FormReading {
  errors: FieldErrors;
  /** What to send: every value of a new record, only what changed otherwise. */
  body: Record<string, unknown>;
}

/** The text of a field, as typed. */
export type Typed = (field: string) => string;
