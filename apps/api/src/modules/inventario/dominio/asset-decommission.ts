// What a baja is made of: the day the asset was retired and why. Pure, like the
// rest of the domain.

import { calendarDate } from "./asset";

const MAX_REASON_LENGTH = 500;
/** Control characters, line and paragraph separators and lone surrogates. */
const FORBIDDEN = /[\p{Cc}\p{Zl}\p{Zp}\p{Cs}]/u;
/** A letter, number, punctuation mark or symbol. */
const GRAPHIC = /[\p{L}\p{N}\p{P}\p{S}]/u;
/** Drawn as nothing, even when it counts as a letter or a symbol. */
const IGNORABLE = /\p{Default_Ignorable_Code_Point}/u;

export interface Decommission {
  /** `YYYY-MM-DD`. */
  decommissionedOn: string;
  decommissionReason: string;
}

/**
 * The reason as stored, or null when it cannot be one: composed (NFC) and
 * trimmed, 1 to 500 characters of which at least one can be seen. Line breaks
 * stay, because a reason may need more than one line; no other control
 * character does.
 */
function reasonText(raw: string): string | null {
  const reason = raw.normalize("NFC").trim();
  if (FORBIDDEN.test(reason.replace(/\n/g, " "))) return null;
  const characters = Array.from(reason);
  const visible = characters.some(
    (character) => GRAPHIC.test(character) && !IGNORABLE.test(character),
  );
  return visible && characters.length <= MAX_REASON_LENGTH ? reason : null;
}

/**
 * The date and the reason sent, as stored, or null when either is missing or
 * cannot be. Anything else that was sent is ignored. Whether the day suits the
 * asset is `allowsDecommissionOn`'s to say.
 */
export function readDecommission(
  sent: Readonly<Record<string, unknown>>,
): Decommission | null {
  const { decommissionedOn, decommissionReason } = sent;
  if (
    typeof decommissionedOn !== "string" ||
    typeof decommissionReason !== "string"
  )
    return null;
  const day = calendarDate(decommissionedOn);
  const reason = reasonText(decommissionReason);
  return day && reason
    ? { decommissionedOn: day, decommissionReason: reason }
    : null;
}

/**
 * An asset is retired on a day that has come, and not before it was acquired.
 * Days are `YYYY-MM-DD`, which compare as the dates they are.
 */
export function allowsDecommissionOn(
  day: string,
  {
    today,
    acquisitionDate,
  }: { today: string; acquisitionDate?: string | null },
): boolean {
  return day <= today && (!acquisitionDate || day >= acquisitionDate);
}
