// An asset as the API answers it, and how it is shown.
import { formatClp } from "@fireguard/shared";
import { hasStrings, isRecord } from "../../api/answers.ts";

export const ASSET_STATES = {
  OPERATIVO: "Operativo",
  EN_MANTENCION: "En mantención",
  DE_BAJA: "De baja",
} as const;

/** The states a person may choose; a baja has its own way. */
export const EDITABLE_STATES = ["OPERATIVO", "EN_MANTENCION"] as const;

export interface Asset {
  id: string;
  code: string;
  name: string;
  categoryId: string;
  placeId: string;
  state: string;
  brand: string | null;
  model: string | null;
  serialNumber: string | null;
  /** A calendar day, `YYYY-MM-DD`. */
  acquisitionDate: string | null;
  /** A calendar day, `YYYY-MM-DD`. */
  expiryDate: string | null;
  /** Whole Chilean pesos, as the residual value. */
  cost: number | null;
  usefulLifeMonths: number | null;
  residualValue: number;
  /** What its QR code carries; only the read by id and a new code answer it. */
  qrToken?: string;
  /** When and why it was retired, as a DE_BAJA asset answers them. */
  decommissionedOn?: string | null;
  decommissionReason?: string | null;
}

const TEXTS_OR_NOTHING = [
  "brand",
  "model",
  "serialNumber",
  "acquisitionDate",
  "expiryDate",
];

/** Only an asset that was retired has them. */
const BAJA_FIELDS = ["decommissionedOn", "decommissionReason"];

export function isAsset(value: unknown): value is Asset {
  if (!isRecord(value)) return false;
  return (
    hasStrings(value, "id", "code", "name", "categoryId", "placeId", "state") &&
    (value.qrToken === undefined || typeof value.qrToken === "string") &&
    TEXTS_OR_NOTHING.every(
      (field) => value[field] === null || typeof value[field] === "string",
    ) &&
    BAJA_FIELDS.every(
      (field) =>
        value[field] === undefined ||
        value[field] === null ||
        typeof value[field] === "string",
    ) &&
    [value.cost, value.usefulLifeMonths].every(
      (number) => number === null || Number.isSafeInteger(number),
    ) &&
    Number.isSafeInteger(value.residualValue)
  );
}

export const readAsset = (body: unknown) =>
  isRecord(body) && isAsset(body.asset) ? body.asset : undefined;

export const NO_DATA = "Sin dato";

/** Turned around as text: a `Date` would move it with the time zone. */
export const formatDay = (day: string | null) =>
  day ? day.split("-").reverse().join("-") : NO_DATA;

export const formatAmount = (amount: number | null) =>
  amount === null ? NO_DATA : formatClp(amount);

export const formatMonths = (months: number | null) => {
  if (months === null) return NO_DATA;
  return months === 1 ? "1 mes" : `${months} meses`;
};

/** A state the web does not know yet is shown as the API names it. */
export const stateLabel = (state: string) =>
  Object.hasOwn(ASSET_STATES, state)
    ? ASSET_STATES[state as keyof typeof ASSET_STATES]
    : state;
