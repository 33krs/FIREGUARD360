import { displayName, displayNameKey } from "../../../common/display-name";

/**
 * The states a creation or an edit may set. The database also has DE_BAJA, which
 * comes with a date and a reason.
 */
export const EDITABLE_STATES = {
  OPERATIVO: "OPERATIVO",
  EN_MANTENCION: "EN_MANTENCION",
} as const;

export type EditableState =
  (typeof EDITABLE_STATES)[keyof typeof EDITABLE_STATES];

/** What a creation or an edit sets, besides the category and the place. */
export interface AssetValues {
  code: string;
  name: string;
  state: EditableState;
  brand: string | null;
  model: string | null;
  serialNumber: string | null;
  /** `YYYY-MM-DD`. */
  acquisitionDate: string | null;
  /** `YYYY-MM-DD`. */
  expiryDate: string | null;
  /** Whole Chilean pesos, as the residual value. */
  cost: number | null;
  usefulLifeMonths: number | null;
  residualValue: number;
}

const CODE = /^[A-Za-z0-9áéíóúüñÁÉÍÓÚÜÑ_./-]{1,50}$/;
const DATE = /^([1-9]\d{3})-(\d{2})-(\d{2})$/;
const MAX_AMOUNT = 999_999_999_999;
const MAX_MONTHS = 2_147_483_647;

/**
 * The code as stored, or null when it cannot be one: as typed, but composed
 * (NFC) and trimmed; 1 to 50 letters, numbers and `-` `_` `.` `/`.
 */
export function assetCode(raw: string): string | null {
  const code = raw.normalize("NFC").trim();
  return CODE.test(code) ? code : null;
}

/** Two codes, as stored, with the same key are the same code. */
export const assetCodeKey = displayNameKey;

/** A day that exists, from year 1000 to 9999, written `YYYY-MM-DD`. */
export function calendarDate(raw: string): string | null {
  const match = DATE.exec(raw);
  if (!match) return null;
  const [year, month, day] = match.slice(1).map(Number);
  // Day 0 of the following month is the last day of this one.
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return month >= 1 && month <= 12 && day >= 1 && day <= last ? raw : null;
}

/** The residual value is at most the cost; without a cost it is 0. */
export function amountsAgree(
  cost: number | null,
  residualValue: number,
): boolean {
  return residualValue <= (cost ?? 0);
}

/** The value as stored, or undefined when what was sent cannot be it. */
type Reader<Value> = (sent: unknown) => Value | undefined;

const text =
  (rule: (raw: string) => string | null): Reader<string> =>
  (sent) =>
    typeof sent === "string" ? (rule(sent) ?? undefined) : undefined;

const wholeNumber =
  (min: number, max: number): Reader<number> =>
  (sent) =>
    typeof sent === "number" &&
    Number.isInteger(sent) &&
    sent >= min &&
    sent <= max
      ? sent
      : undefined;

/** A field that may be left empty: null empties it. */
const optional =
  <Value>(read: Reader<Value>): Reader<Value | null> =>
  (sent) =>
    sent === null ? null : read(sent);

const state: Reader<EditableState> = (sent) =>
  typeof sent === "string" && Object.hasOwn(EDITABLE_STATES, sent)
    ? (sent as EditableState)
    : undefined;

const amount = wholeNumber(0, MAX_AMOUNT);

const READERS: {
  [Field in keyof AssetValues]: Reader<AssetValues[Field]>;
} = {
  code: text(assetCode),
  name: text(displayName),
  state,
  brand: optional(text(displayName)),
  model: optional(text(displayName)),
  serialNumber: optional(text(displayName)),
  acquisitionDate: optional(text(calendarDate)),
  expiryDate: optional(text(calendarDate)),
  cost: optional(amount),
  usefulLifeMonths: optional(wholeNumber(1, MAX_MONTHS)),
  // Empty means 0.
  residualValue: (sent) => (sent === null ? 0 : amount(sent)),
};

/**
 * The fields sent, as stored, or null when one of them cannot be. A field left
 * out stays out of the result; anything else that was sent is ignored.
 */
export function assetValues(
  sent: Readonly<Record<string, unknown>>,
): Partial<AssetValues> | null {
  const values: Record<string, unknown> = {};
  for (const [field, read] of Object.entries(READERS)) {
    if (sent[field] === undefined) continue;
    const value = read(sent[field]);
    if (value === undefined) return null;
    values[field] = value;
  }
  return values as Partial<AssetValues>;
}
