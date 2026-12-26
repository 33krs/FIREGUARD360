// An asset as the API answers it, and how it is shown.
import type { Asset, Container } from "../types/asset.ts";
import { hasStrings, isRecord } from "./answers.ts";
import { formatClp } from "./pesos.ts";

export const ASSET_STATES = {
  OPERATIVO: "Operativo",
  EN_MANTENCION: "En mantención",
  DE_BAJA: "De baja",
} as const;

export const isContainer = (value: unknown): value is Container =>
  isRecord(value) &&
  hasStrings(value, "id", "code", "name") &&
  (value.placeId === null || typeof value.placeId === "string");

const TEXTS_OR_NOTHING = [
  "brand",
  "model",
  "serialNumber",
  "acquisitionDate",
  "expiryDate",
];

/** Only an asset that was retired has them. */
const BAJA_FIELDS = ["decommissionedOn", "decommissionReason"];

/** In a place or inside a cart: one of the two, never both and never neither. */
function isLocation({ placeId, containerId }: Record<string, unknown>) {
  const held = (id: unknown) => id === null || typeof id === "string";
  return (
    held(placeId) &&
    held(containerId) &&
    (placeId === null) !== (containerId === null)
  );
}

export function isAsset(value: unknown): value is Asset {
  if (!isRecord(value)) return false;
  return (
    hasStrings(value, "id", "code", "name", "categoryId", "state") &&
    isLocation(value) &&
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

/** A state not known yet is shown as the API names it. */
export const stateLabel = (state: string) =>
  Object.hasOwn(ASSET_STATES, state)
    ? ASSET_STATES[state as keyof typeof ASSET_STATES]
    : state;
