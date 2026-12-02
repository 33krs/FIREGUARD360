// The Chilean RUT as the API keeps it. `@fireguard/shared` has the same rule for
// the web, but the API is CommonJS and that package is ES module source, so it
// cannot import it: test/chilean-rut.test.cjs pins that the two agree. Pure, so
// a module's domain may use it.

/** The check digit of a body of digits, by module 11. */
function verifierOf(body: string): string {
  let sum = 0;
  let multiplier = 2;
  for (let index = body.length - 1; index >= 0; index -= 1) {
    sum += Number(body[index]) * multiplier;
    multiplier = multiplier === 7 ? 2 : multiplier + 1;
  }
  const result = 11 - (sum % 11);
  if (result === 11) return "0";
  return result === 10 ? "K" : String(result);
}

/**
 * The RUT as stored: the body without dots, a hyphen and the check digit, with
 * an upper case K (`12345678-5`). Null when the text is not a valid RUT. It is
 * accepted with its dots in groups of three or without them, and it needs its
 * hyphen.
 */
export function canonicalRut(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const match = /^([\d.]+)-([\dkK])$/.exec(value.trim());
  if (!match) return null;
  const [, written, check] = match;
  const dotted = written.includes(".");
  const grouped = /^\d{1,3}(?:\.\d{3})+$/.test(written);
  const body = written.replaceAll(".", "");
  if (
    body.length > 8 ||
    body.startsWith("0") ||
    (dotted ? !grouped : !/^\d{1,8}$/.test(written))
  )
    return null;
  const verifier = check.toUpperCase();
  return verifierOf(body) === verifier ? `${body}-${verifier}` : null;
}
