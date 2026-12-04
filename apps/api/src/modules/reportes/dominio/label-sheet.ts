/** The sides a QR can be printed with, in centimetres; 2 is the least. */
export const LABEL_SIZES = [2, 3, 5] as const;

export type LabelSize = (typeof LABEL_SIZES)[number];

/** The most one document holds; it is built in memory. */
export const MAX_LABELS = 500;

export interface Label {
  code: string;
  name: string;
  /** All that its QR carries. */
  address: string;
}

export const isLabelSize = (value: unknown): value is LabelSize =>
  (LABEL_SIZES as readonly unknown[]).includes(value);

/**
 * Codes in the order a person counts them: B-2 before B-10. Those that count
 * the same, such as A-1 and A-01, are ordered as text.
 */
export const byCode = (one: { code: string }, other: { code: string }) =>
  one.code.localeCompare(other.code, "es", { numeric: true }) ||
  (one.code < other.code ? -1 : Number(one.code > other.code));
