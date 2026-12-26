// The form of a baja: the day an asset was retired and why. The API's rules are
// repeated here because its refusal does not say which field was wrong.
import { dayOf, isCalendarDay, textOf, textProblem } from "@fireguard/shared";
import { problems, type FormReading, type Typed } from "../form.ts";
import { formatDay } from "./asset.ts";

export { dayOf, isCalendarDay, textOf, textProblem };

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

const reasonProblem = (reason: string) =>
  reason
    ? textProblem(reason, "Escriba un motivo que se pueda leer.")
    : "Escriba el motivo de la baja.";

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
  const reason = textOf(typed("decommissionReason"));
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
