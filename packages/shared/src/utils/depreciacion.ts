import type { StraightLineDepreciationInput } from "../types/depreciacion.ts";

export function calculateStraightLineBookValue(
  input: StraightLineDepreciationInput,
): number {
  if (typeof input !== "object" || input === null) {
    throw new TypeError("Depreciation input must be an object");
  }

  const {
    acquisitionCostClp,
    residualValueClp,
    elapsedMonths,
    usefulLifeMonths,
  } = input;
  const amounts = [acquisitionCostClp, residualValueClp];
  const periods = [elapsedMonths, usefulLifeMonths];

  if (![...amounts, ...periods].every(Number.isSafeInteger)) {
    throw new RangeError("Depreciation inputs must be safe integers");
  }

  if (
    acquisitionCostClp < 0 ||
    residualValueClp < 0 ||
    residualValueClp > acquisitionCostClp ||
    elapsedMonths < 0 ||
    usefulLifeMonths <= 0
  ) {
    throw new RangeError("Depreciation inputs are outside the supported range");
  }

  const calculatedValue =
    (acquisitionCostClp * (usefulLifeMonths - elapsedMonths)) /
    usefulLifeMonths;

  return Math.max(residualValueClp, calculatedValue);
}
