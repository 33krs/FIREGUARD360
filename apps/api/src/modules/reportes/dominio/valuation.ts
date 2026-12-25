// What an asset is worth today, by straight-line depreciation. The rule is the
// one of `@fireguard/shared`, which the API cannot import (see
// common/chilean-rut): test/valuation.test.cjs pins that the two agree.

/** What the value of an asset is worked out from. */
export interface AssetToValue {
  /** Whole Chilean pesos, as the residual value. */
  cost: number | null;
  residualValue: number;
  usefulLifeMonths: number | null;
  /** A calendar day, `YYYY-MM-DD`. */
  acquisitionDate: string | null;
}

export interface InventoryValue {
  /** Whole Chilean pesos. */
  total: number;
  /** How many assets the total adds. */
  valued: number;
  /** How many it leaves out, for lack of data. */
  withoutData: number;
}

const parts = (day: string) => day.split("-").map(Number);

/**
 * The whole months from one calendar day to another, none when it is still to
 * come. A month counts once its day is reached, or its last day when it has no
 * such day.
 */
export function elapsedMonths(from: string, to: string): number {
  const [fromYear, fromMonth, fromDay] = parts(from);
  const [toYear, toMonth, toDay] = parts(to);
  const lastDay = new Date(Date.UTC(toYear, toMonth, 0)).getUTCDate();
  const reached = toDay >= Math.min(fromDay, lastDay);
  const months =
    (toYear - fromYear) * 12 + (toMonth - fromMonth) - (reached ? 0 : 1);
  return Math.max(months, 0);
}

/** In whole pesos, or null when some of the data it needs is missing. */
export function currentValue(
  { cost, residualValue, usefulLifeMonths, acquisitionDate }: AssetToValue,
  today: string,
): number | null {
  if (cost === null || usefulLifeMonths === null || acquisitionDate === null)
    return null;
  const left = usefulLifeMonths - elapsedMonths(acquisitionDate, today);
  // Divided last: a fraction in between would round some half pesos down.
  return Math.round(Math.max(residualValue, (cost * left) / usefulLifeMonths));
}

/** Adds the values as shown, so that it is the sum of what a list says. */
export function totalOf(
  assets: readonly AssetToValue[],
  today: string,
): InventoryValue {
  const values = assets.flatMap((asset) => currentValue(asset, today) ?? []);
  return {
    total: values.reduce((sum, value) => sum + value, 0),
    valued: values.length,
    withoutData: assets.length - values.length,
  };
}
