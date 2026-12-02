// The form of a baja: the day an asset was retired and why. The API's rules are
// repeated here because its refusal does not say which field was wrong.
import { problems, type FormReading, type Typed } from "../form.ts";
import { formatDay } from "./asset.ts";

const DAY = /^([1-9]\d{3})-(\d{2})-(\d{2})$/;
const MAX_REASON_LENGTH = 500;
/** Control characters, line and paragraph separators and lone surrogates. */
const FORBIDDEN = /[\p{Cc}\p{Zl}\p{Zp}\p{Cs}]/u;
/** A letter, number, punctuation mark or symbol. */
const GRAPHIC = /[\p{L}\p{N}\p{P}\p{S}]/u;
/** Drawn as nothing, even when it counts as a letter or a symbol. */
const IGNORABLE = /\p{Default_Ignorable_Code_Point}/u;

/** The day on the clock of the person who asks, as `YYYY-MM-DD`. */
export function dayOf(date: Date): string {
  const pad = (number: number, digits = 2) =>
    String(number).padStart(digits, "0");
  return `${pad(date.getFullYear(), 4)}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** Whether the text is a day of the calendar, such as 2026-02-28. */
function isCalendarDay(text: string): boolean {
  const parts = DAY.exec(text);
  if (!parts) return false;
  const [year, month, day] = parts.slice(1).map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

/** The reason as it is stored, composed and trimmed, with its line breaks as LF. */
const reasonOf = (typed: string) =>
  typed.replace(/\r\n/g, "\n").normalize("NFC").trim();

function dayProblem(
  day: string,
  partial: boolean,
  { today, acquisitionDate }: { today: string; acquisitionDate: string | null },
): string | undefined {
  if (partial) return "Escriba una fecha completa.";
  if (!day) return "Escriba la fecha de la baja.";
  if (!isCalendarDay(day)) return "Escriba una fecha completa.";
  if (day > today) return "La fecha no puede ser posterior a hoy.";
  if (acquisitionDate && day < acquisitionDate)
    return `La fecha no puede ser anterior a la adquisición (${formatDay(acquisitionDate)}).`;
  return undefined;
}

function reasonProblem(reason: string): string | undefined {
  if (!reason) return "Escriba el motivo de la baja.";
  // Line breaks stay, because a reason may need more than one line.
  if (FORBIDDEN.test(reason.replaceAll("\n", " ")))
    return "Quite los caracteres que no se pueden guardar.";
  // Characters, not the units a string is counted in.
  if (Array.from(reason).length > MAX_REASON_LENGTH)
    return `Use hasta ${MAX_REASON_LENGTH} caracteres.`;
  const visible = Array.from(reason).some(
    (character) => GRAPHIC.test(character) && !IGNORABLE.test(character),
  );
  return visible ? undefined : "Escriba un motivo que se pueda leer.";
}

/**
 * Read and check the form of a baja. `incomplete` names the fields typed only in
 * part, which would otherwise read as empty.
 */
export function readDecommissionForm(
  typed: Typed,
  incomplete: ReadonlySet<string>,
  where: { today: string; acquisitionDate: string | null },
): FormReading {
  const day = typed("decommissionedOn");
  const reason = reasonOf(typed("decommissionReason"));
  return {
    errors: problems({
      decommissionedOn: dayProblem(
        day,
        incomplete.has("decommissionedOn"),
        where,
      ),
      decommissionReason: reasonProblem(reason),
    }),
    body: { decommissionedOn: day, decommissionReason: reason },
  };
}
