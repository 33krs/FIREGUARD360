// How the list of assets is searched and paged. Pure, like the rest of the domain.

import { Buffer } from "node:buffer";

/** The states the list can be asked for. */
export const LISTABLE_STATES = [
  "OPERATIVO",
  "EN_MANTENCION",
  "DE_BAJA",
] as const;

/** Control characters and lone surrogates: the database cannot hold them. */
const UNSTORABLE = /[\p{Cc}\p{Cs}]/u;
const MAX_SEARCH_LENGTH = 100;
const MAX_SEARCH_WORDS = 8;
const FOUR_DIGIT_YEAR = /^[1-9]\d{3}-/;
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Without accents and in lower case, so "Pitón" and "PITON" are the same. */
export function foldForSearch(text: string): string {
  // Apart first, so that an accent typed apart is dropped like a composed one.
  return text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
}

/**
 * What an asset is found by: its code, its name and its serial number, folded.
 * It is stored with the asset (the migration `9d_asset_search_key` writes the same for
 * those that already existed) and must be written again whenever one changes.
 */
export function assetSearchKey(asset: {
  code: string;
  name: string;
  serialNumber: string | null;
}): string {
  return [asset.code, asset.name, asset.serialNumber]
    .filter((part): part is string => !!part)
    .map(foldForSearch)
    .join(" ");
}

/**
 * The words of a search, folded and without repeats: an asset is found when it
 * has every one. Blank is no search, and null is a search that cannot be one:
 * more than 100 characters, or characters the database cannot hold. Whitespace
 * of any kind only separates words.
 */
export function searchWords(raw: string): string[] | null {
  const text = raw.trim();
  if (Array.from(text).length > MAX_SEARCH_LENGTH) return null;
  if (UNSTORABLE.test(text.replace(/\s+/g, " "))) return null;
  const words = [
    ...new Set(
      foldForSearch(text)
        .split(/\s+/)
        .filter((word) => word !== ""),
    ),
  ];
  return words.length > MAX_SEARCH_WORDS ? null : words;
}

/**
 * A word as the database's LIKE must be given it, so that `%`, `_` and `\` are
 * looked for as the characters they are. The database's own escape character is
 * the backslash.
 */
export function escapeLike(word: string): string {
  return word.replace(/[\\%_]/g, "\\$&");
}

/**
 * Where a page ended: the moment an asset was registered and its identifier,
 * the two things the list is ordered by. It is opaque to whoever asks.
 */
export function encodeCursor(createdAt: Date, id: string): string {
  return Buffer.from(JSON.stringify([createdAt.toISOString(), id])).toString(
    "base64url",
  );
}

/** What `encodeCursor` made, or null for anything else. */
export function decodeCursor(
  text: string,
): { createdAt: Date; id: string } | null {
  // Only what this made: padding or stray characters would read the same.
  const bytes = Buffer.from(text, "base64url");
  if (bytes.toString("base64url") !== text) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(bytes.toString("utf8"));
  } catch {
    return null;
  }
  if (!Array.isArray(parsed) || parsed.length !== 2) return null;
  const [moment, id] = parsed as unknown[];
  if (typeof moment !== "string" || typeof id !== "string") return null;
  const createdAt = new Date(moment);
  // Years 1000 to 9999, as every date of the API: the database holds more
  // than a calendar does, and less than the years a Date can write.
  const valid =
    !Number.isNaN(createdAt.getTime()) &&
    createdAt.toISOString() === moment &&
    FOUR_DIGIT_YEAR.test(moment) &&
    ID.test(id);
  return valid ? { createdAt, id } : null;
}
