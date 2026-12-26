// What names a person of the registry. Pure: no database, no framework.

import { canonicalRut } from "../../../common/chilean-rut";
import { displayName, displayNameKey } from "../../../common/display-name";

/** A person is named as a category or a place is: one line of 1 to 100 characters. */
export const personName = displayName;

/** Only to order the registry: two people may have the same name. */
export const personNameKey = displayNameKey;

/** The RUT as stored, or null when the text is not one. */
export const personRut = canonicalRut;

/** What is left of the name of a person whose data was erased. */
export const ERASED_NAME = "Persona eliminada";
