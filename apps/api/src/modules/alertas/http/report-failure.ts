import { Logger } from "@nestjs/common";

/** The message of a database error can quote stored values, so it is left out. */
export function reportFailure(
  context: string,
  what: string,
  error: unknown,
): void {
  const { code, name } = error as { code?: string; name?: string };
  Logger.error(`${what}: ${code ?? name}`, context);
}
