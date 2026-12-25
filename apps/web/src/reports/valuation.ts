// What the inventory is worth today, as the API works it out, and how it is said.
import { formatClp } from "@fireguard/shared";
import { isRecord } from "../api/answers.ts";

export interface InventoryValue {
  /** Whole Chilean pesos. */
  total: number;
  /** How many assets the total adds. */
  valued: number;
  /** How many it leaves out, for lack of data. */
  withoutData: number;
}

export interface AssetValue {
  /** Whole Chilean pesos; null when some of the data it needs is missing. */
  currentValue: number | null;
}

const valuationIn = (body: unknown) =>
  isRecord(body) && isRecord(body.valuation) ? body.valuation : undefined;

export function readInventoryValue(body: unknown): InventoryValue | undefined {
  const { total, valued, withoutData } = valuationIn(body) ?? {};
  return typeof total === "number" &&
    typeof valued === "number" &&
    typeof withoutData === "number"
    ? { total, valued, withoutData }
    : undefined;
}

export function readAssetValue(body: unknown): AssetValue | undefined {
  const { currentValue } = valuationIn(body) ?? {};
  return currentValue === null || typeof currentValue === "number"
    ? { currentValue }
    : undefined;
}

export const formatValue = (value: number | null) =>
  value === null ? "Sin datos" : formatClp(value);

const assets = (count: number) =>
  count === 1 ? "1 activo" : `${count} activos`;

/** How many assets the total adds, and how many it leaves out. */
export function countText({ valued, withoutData }: InventoryValue): string {
  const added = `Suma ${assets(valued)}.`;
  if (withoutData === 0) return added;
  const left = withoutData === 1 ? "quedó" : "quedaron";
  return `${added} ${assets(withoutData)} ${left} afuera por falta de datos.`;
}
