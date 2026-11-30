// What a person is told when the inventory cannot be read or saved.
import { ApiError } from "../api/http.ts";
import { serverProblem } from "../session/messages.ts";
import { NotSent } from "../session/session.ts";

/** The kinds of record, as the API addresses them. */
export type Collection = "assets" | "categories" | "places";

export interface SaveProblem {
  message: string;
  /** The field at fault, when one is. */
  field?: string;
}

const TAKEN: Record<Collection, SaveProblem> = {
  assets: {
    field: "code",
    message:
      "Ya existe un activo con ese código. Las mayúsculas y minúsculas no lo distinguen.",
  },
  categories: {
    field: "name",
    message: "Ya existe una categoría con ese nombre.",
  },
  places: {
    field: "name",
    message: "Ya hay un lugar con ese nombre en ese nivel.",
  },
};

/** The one other conflict: its reason is how the API tells them apart. */
const CYCLE_REASON = "A place cannot be moved inside itself";
const CYCLE: SaveProblem = {
  field: "parentId",
  message:
    "Un lugar no puede quedar dentro de sí mismo ni de otro que está dentro de él.",
};

const GONE: Record<Collection, string> = {
  assets: "No se guardó: el activo, su categoría o su lugar ya no existe.",
  categories: "No se guardó: la categoría ya no existe.",
  places: "No se guardó: el lugar, o el que lo contiene, ya no existe.",
};

const statusOf = (error: unknown) =>
  error instanceof ApiError ? error.status : undefined;

export const isNotFound = (error: unknown) => statusOf(error) === 404;

export function saveProblem(
  error: unknown,
  collection: Collection,
): SaveProblem {
  if (error instanceof NotSent)
    return {
      message:
        error.cause === undefined
          ? "No se guardó: la sesión cambió."
          : `No se guardó. ${serverProblem(error.cause)}`,
    };
  switch (statusOf(error)) {
    case 400:
      return {
        message:
          "No se guardó: el servidor no aceptó los datos. Revise los campos e inténtelo de nuevo.",
      };
    // Also what the API answers when it cannot look the membership up.
    case 403:
      return {
        message:
          "No se guardó: su cuenta no tiene permiso para hacer cambios. Puede que su rol haya cambiado; si cree que es un error, inténtelo de nuevo.",
      };
    case 404:
      return { message: GONE[collection] };
    case 409:
      return error instanceof ApiError && error.reason === CYCLE_REASON
        ? CYCLE
        : TAKEN[collection];
    // Without an answer, or with a success that cannot be understood, the
    // change may have been made.
    case 200:
    case null:
    case 502:
    case 504:
      return {
        message: `No se pudo confirmar que se guardó. ${serverProblem(error)}`,
      };
    default:
      return { message: `No se pudo guardar. ${serverProblem(error)}` };
  }
}

export function loadProblem(error: unknown): string {
  if (statusOf(error) === 403)
    return "El servidor no permitió ver esta información. Puede que su rol haya cambiado; inténtelo de nuevo.";
  return `No se pudo cargar. ${serverProblem(error)}`;
}
