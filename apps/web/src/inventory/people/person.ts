import {
  formatChileanRut,
  isValidChileanRut,
  matchPeople,
  readPeople,
  rutLabel,
  type Person,
} from "@fireguard/shared";
import {
  changesOf,
  nameProblem,
  problems,
  type FormReading,
  type Typed,
} from "../form.ts";

export { matchPeople, readPeople, rutLabel, type Person };

export const PERSON_SHEET_FILE = "hoja-de-cargo.pdf";

/** Why their personal data cannot be erased yet, when something stops it. */
export function erasureBlock(person: Person, held: number) {
  if (held > 0)
    return "Para eliminar sus datos, primero devuelva el material que tiene asignado.";
  if (person.userId !== null)
    return "Para eliminar sus datos, primero quite el vínculo con su cuenta, desde Editar.";
}

const RUT_PROBLEM =
  "El RUT no es válido. Escríbalo con su guion y su dígito verificador, por ejemplo 12.345.678-5.";

/** The RUT as the API stores it, when what was typed is one. */
const storedRut = (text: string) =>
  isValidChileanRut(text)
    ? formatChileanRut(text).replaceAll(".", "")
    : undefined;

/**
 * What the form says of a person. The member is read only when it was offered:
 * a form without it must not be taken as asking to unlink the person. A new
 * person is always active, so only an edit reads that.
 */
export function readPersonForm(
  typed: Typed,
  before: Person | undefined,
  linking: boolean,
): FormReading {
  const name = typed("name").trim();
  const text = typed("rut").trim();
  const rut = storedRut(text);
  const errors = problems({
    name: nameProblem(name, "Escriba el nombre."),
    rut: !text ? "Escriba el RUT." : rut ? undefined : RUT_PROBLEM,
  });
  if (Object.keys(errors).length || rut === undefined)
    return { errors, body: {} };

  const userId = typed("userId");
  if (!before)
    return {
      errors,
      body: { name, rut, ...(linking && userId && { userId }) },
    };
  return {
    errors,
    body: changesOf(before, {
      name,
      rut,
      active: typed("active") === "on",
      ...(linking && { userId: userId || null }),
    }),
  };
}
