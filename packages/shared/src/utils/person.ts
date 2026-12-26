import type { Person } from "../types/person.ts";
import { hasStrings, isRecord, listIn } from "./answers.ts";
import { formatChileanRut, isValidChileanRut } from "./rut.ts";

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
