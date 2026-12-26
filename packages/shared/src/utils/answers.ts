// What the API answers is checked before it is used.
export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

export const hasStrings = (value: unknown, ...fields: string[]) =>
  isRecord(value) && fields.every((field) => typeof value[field] === "string");

/** The named list of an answer, when every item of it is what it should be. */
export function listIn<Item>(
  body: unknown,
  name: string,
  isItem: (value: unknown) => value is Item,
): Item[] | undefined {
  if (!isRecord(body)) return undefined;
  const list = body[name];
  return Array.isArray(list) && list.every(isItem) ? list : undefined;
}
