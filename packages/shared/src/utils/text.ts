// Free text as it is stored: a reason or a note.
const MAX_REASON_LENGTH = 500;
/** Control characters, line and paragraph separators and lone surrogates. */
const FORBIDDEN = /[\p{Cc}\p{Zl}\p{Zp}\p{Cs}]/u;
/** A letter, number, punctuation mark or symbol. */
const GRAPHIC = /[\p{L}\p{N}\p{P}\p{S}]/u;
/** Drawn as nothing, even when it counts as a letter or a symbol. */
const IGNORABLE = /\p{Default_Ignorable_Code_Point}/u;

/** A free text as it is stored, composed and trimmed, with its line breaks as LF. */
export const textOf = (typed: string) =>
  typed.replace(/\r\n/g, "\n").normalize("NFC").trim();

/**
 * What is wrong with a free text that is there, such as the reason of a baja
 * or the note of a movement, which share their limits: characters that cannot
 * be stored, too many, or none that can be seen. `unreadable` says the last.
 */
export function textProblem(
  text: string,
  unreadable: string,
  max = MAX_REASON_LENGTH,
): string | undefined {
  // Line breaks stay, because a text may need more than one line.
  if (FORBIDDEN.test(text.replaceAll("\n", " ")))
    return "Quite los caracteres que no se pueden guardar.";
  // Characters, not the units a string is counted in.
  if (Array.from(text).length > max) return `Use hasta ${max} caracteres.`;
  const visible = Array.from(text).some(
    (character) => GRAPHIC.test(character) && !IGNORABLE.test(character),
  );
  return visible ? undefined : unreadable;
}
