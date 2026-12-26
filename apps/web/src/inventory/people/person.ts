import { formatChileanRut, isValidChileanRut } from "@fireguard/shared";
import { hasStrings, isRecord, listIn } from "../../api/answers.ts";
import {
  changesOf,
  nameProblem,
  problems,
  type FormReading,
  type Typed,
} from "../form.ts";

export const PERSON_SHEET_FILE = "hoja-de-cargo.pdf";

export interface Person {
  id: string;
  name: string;
  /**
   * As the API stores it: no dots, a hyphen, an uppercase K. Null once their
   * personal data was erased.
   */
  rut: string | null;
  active: boolean;
  /** The member of the organization this person is, when one is. */
  userId: string | null;
}

const isPerson = (value: unknown): value is Person =>
  isRecord(value) &&
  hasStrings(value, "id", "name") &&
  (value.rut === null || typeof value.rut === "string") &&
  typeof value.active === "boolean" &&
  (value.userId === null || typeof value.userId === "string");

export const readPeople = (body: unknown) => listIn(body, "people", isPerson);

/** A RUT as it is written: dots and hyphen. What cannot be is left as it is. */
export const rutLabel = (rut: string | null) => {
  if (rut === null) return "Sin RUT";
  return isValidChileanRut(rut) ? formatChileanRut(rut) : rut;
};

/** Why their personal data cannot be erased yet, when something stops it. */
export function erasureBlock(person: Person, held: number) {
  if (held > 0)
    return "Para eliminar sus datos, primero devuelva el material que tiene asignado.";
  if (person.userId !== null)
    return "Para eliminar sus datos, primero quite el vínculo con su cuenta, desde Editar.";
}

/** Without capitals, accents or the spaces around and between the words. */
const plain = (text: string) =>
  text
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();

/** Only digits, dots, hyphens, spaces and K, with a digit: a RUT being typed. */
const LOOKS_LIKE_A_RUT = /^(?=.*\d)[\d.\-\sk]+$/i;

/** The digits and the check digit of a RUT, however it was written. */
const rutKey = (text: string) => text.replace(/[^\dk]/gi, "").toUpperCase();

/**
 * The people whose name or RUT contain what was typed, in the order they came.
 * A search that is not a RUT is not looked for among them: a K in a name would
 * otherwise find every RUT that ends in K.
 */
export function matchPeople(people: Person[], search: string) {
  const name = plain(search);
  if (!name) return people;
  const rut = LOOKS_LIKE_A_RUT.test(name) ? rutKey(name) : "";
  return people.filter(
    (person) =>
      plain(person.name).includes(name) ||
      (rut !== "" && person.rut !== null && rutKey(person.rut).includes(rut)),
  );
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
