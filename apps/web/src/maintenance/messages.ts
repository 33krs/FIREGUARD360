// What a person is told when maintenance cannot be saved or read. The API's
// reasons are how its conflicts are told apart (see the test that reads them
// from its source).
import { ApiError } from "../api/http.ts";
import { isUnconfirmed, type SaveProblem } from "../inventory/messages.ts";
import { NotSent } from "../session/session.ts";
import { serverProblem } from "../session/messages.ts";

/** The one conflict of a plan: an asset that was retired has no maintenance. */
export const DECOMMISSIONED_REASON =
  "A decommissioned asset has no maintenance";

/** `editing`: the plan was being changed, not created. */
export function planProblem(error: unknown, editing = false): SaveProblem {
  if (error instanceof NotSent)
    return {
      message:
        error.cause === undefined
          ? "No se guardó: la sesión cambió."
          : `No se guardó. ${serverProblem(error.cause)}`,
    };
  if (isUnconfirmed(error))
    return {
      message: `No se pudo confirmar que se guardó. ${serverProblem(error)}`,
    };
  switch (error instanceof ApiError ? error.status : undefined) {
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
      return {
        message: editing
          ? "No se guardó: el plan ya no existe."
          : "No se guardó: la categoría o el activo ya no existe.",
      };
    case 409:
      return {
        message:
          error instanceof ApiError && error.reason === DECOMMISSIONED_REASON
            ? "No se guardó: el activo está dado de baja y ya no tiene mantención."
            : "No se guardó: el servidor lo rechazó. Actualice la página e inténtelo de nuevo.",
      };
    default:
      return { message: `No se pudo guardar. ${serverProblem(error)}` };
  }
}
