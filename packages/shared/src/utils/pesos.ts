export function formatClp(amount: number): string {
  if (!Number.isSafeInteger(amount)) {
    throw new RangeError("CLP amount must be a safe integer");
  }

  const groupedAmount = String(Math.abs(amount)).replace(
    /\B(?=(\d{3})+(?!\d))/g,
    ".",
  );
  const sign = amount < 0 ? "-" : "";

  return `${sign}$${groupedAmount}`;
}
