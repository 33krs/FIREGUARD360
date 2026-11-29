// The one rule for the names people give to what the inventory keeps, such as
// categories and places. Pure, so a module's domain may use it.

const MAX_LENGTH = 100;
/** Control characters, line and paragraph separators and lone surrogates. */
const FORBIDDEN = /[\p{Cc}\p{Zl}\p{Zp}\p{Cs}]/u;
/** A letter, number, punctuation mark or symbol. */
const GRAPHIC = /[\p{L}\p{N}\p{P}\p{S}]/u;
/** Drawn as nothing, even when it counts as a letter or a symbol. */
const IGNORABLE = /\p{Default_Ignorable_Code_Point}/u;

/**
 * The name as stored, or null when it cannot be one. It is composed (NFC) and
 * trimmed, with each run of spaces as one: one line of 1 to 100 characters, of
 * which at least one can be seen.
 */
export function displayName(raw: string): string | null {
  // Composed first, so that an accent typed apart is not counted twice.
  const trimmed = raw.normalize("NFC").trim();
  // Before collapsing spaces: a tab or a line break is not one of them.
  if (FORBIDDEN.test(trimmed)) return null;
  const name = trimmed.replace(/\s+/g, " ");
  const characters = Array.from(name);
  const visible = characters.some(
    (character) => GRAPHIC.test(character) && !IGNORABLE.test(character),
  );
  return visible && characters.length <= MAX_LENGTH ? name : null;
}

/** Two names, as stored, with the same key are the same name. */
export function displayNameKey(name: string): string {
  // Composed again: only the lower case of some letters has a composed form.
  return name.toLowerCase().normalize("NFC");
}
