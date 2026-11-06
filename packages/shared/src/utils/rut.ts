interface ParsedRut {
  body: string;
  verifier: string;
}

function parseRut(value: unknown): ParsedRut | null {
  if (typeof value !== "string") {
    return null;
  }

  const match = /^([\d.]+)-([\dkK])$/.exec(value.trim());

  if (!match) {
    return null;
  }

  const [, formattedBody, verifier] = match;
  const body = formattedBody.replaceAll(".", "");
  const hasDots = formattedBody.includes(".");
  const validGrouping = /^\d{1,3}(?:\.\d{3})+$/.test(formattedBody);

  if (
    body.length < 1 ||
    body.length > 8 ||
    body.startsWith("0") ||
    (hasDots && !validGrouping) ||
    (!hasDots && !/^\d{1,8}$/.test(formattedBody))
  ) {
    return null;
  }

  return { body, verifier: verifier.toUpperCase() };
}

function calculateVerifier(body: string): string {
  let sum = 0;
  let multiplier = 2;

  for (let index = body.length - 1; index >= 0; index -= 1) {
    sum += Number(body[index]) * multiplier;
    multiplier = multiplier === 7 ? 2 : multiplier + 1;
  }

  const result = 11 - (sum % 11);

  if (result === 11) {
    return "0";
  }

  if (result === 10) {
    return "K";
  }

  return String(result);
}

export function isValidChileanRut(value: unknown): boolean {
  const parsedRut = parseRut(value);

  return (
    parsedRut !== null &&
    calculateVerifier(parsedRut.body) === parsedRut.verifier
  );
}

export function formatChileanRut(value: string): string {
  const parsedRut = parseRut(value);

  if (!parsedRut || calculateVerifier(parsedRut.body) !== parsedRut.verifier) {
    throw new RangeError("Invalid Chilean RUT");
  }

  const formattedBody = parsedRut.body.replace(/\B(?=(\d{3})+(?!\d))/g, ".");

  return `${formattedBody}-${parsedRut.verifier}`;
}
