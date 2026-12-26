// What one asset is worth today, as the API works it out, and how it is said.
import type { AssetValue } from "../types/valuation.ts";
import { isRecord } from "./answers.ts";
import { formatClp } from "./pesos.ts";

/** The figures of an answer of the valuation, when it has them. */
export const valuationIn = (body: unknown) =>
  isRecord(body) && isRecord(body.valuation) ? body.valuation : undefined;

export const isWhole = (value: unknown): value is number =>
  Number.isSafeInteger(value);

export function readAssetValue(body: unknown): AssetValue | undefined {
  const { currentValue } = valuationIn(body) ?? {};
  return currentValue === null || isWhole(currentValue)
    ? { currentValue }
    : undefined;
}

export const formatValue = (value: number | null) =>
  value === null ? "Sin datos" : formatClp(value);
