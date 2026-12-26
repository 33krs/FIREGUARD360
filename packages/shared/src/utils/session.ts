import type { SessionAnswer } from "../types/session.ts";

const hasStrings = (value: unknown, ...fields: string[]) =>
  typeof value === "object" &&
  value !== null &&
  fields.every(
    (field) => typeof (value as Record<string, unknown>)[field] === "string",
  );

/** What the API answers is checked before it is used. */
export function isSessionAnswer(body: unknown): body is SessionAnswer {
  if (typeof body !== "object" || body === null) return false;
  const { account, organizations } = body as Record<string, unknown>;
  return (
    hasStrings(account, "id", "email") &&
    Array.isArray(organizations) &&
    organizations.every((organization) =>
      hasStrings(organization, "id", "name", "role"),
    )
  );
}
