// What the inventory is worth today, as the API works it out, and how it is said.
import { isWhole, valuationIn } from "@fireguard/shared";

export { formatValue, readAssetValue } from "@fireguard/shared";
export type { AssetValue } from "@fireguard/shared";

export interface InventoryValue {
  /** Whole Chilean pesos. */
  total: number;
  /** How many assets the total adds. */
  valued: number;
  /** How many it leaves out, for lack of data. */
  withoutData: number;
}

export function readInventoryValue(body: unknown): InventoryValue | undefined {
  const { total, valued, withoutData } = valuationIn(body) ?? {};
  return isWhole(total) && isWhole(valued) && isWhole(withoutData)
    ? { total, valued, withoutData }
    : undefined;
}

const assets = (count: number) =>
  count === 1 ? "1 activo" : `${count} activos`;

/** How many assets the total adds, and how many it leaves out. */
export function countText({ valued, withoutData }: InventoryValue): string {
  const added = `Suma ${assets(valued)}.`;
  if (withoutData === 0) return added;
  const left = withoutData === 1 ? "quedó" : "quedaron";
  return `${added} ${assets(withoutData)} ${left} afuera por falta de datos.`;
}
