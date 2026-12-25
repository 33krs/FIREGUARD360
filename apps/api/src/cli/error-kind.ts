/** Only an error's name and code: its message may quote the connection. */
export function errorKind(error: unknown): string {
  const { code, name } = (error ?? {}) as { code?: unknown; name?: unknown };
  const detail = [name, code].filter(
    (part) => typeof part === "string" && /^[A-Za-z0-9_]+$/.test(part),
  );
  return detail.join(" ") || "unknown error";
}
