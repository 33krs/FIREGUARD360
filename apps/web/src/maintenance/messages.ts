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

/** What the API says when it refuses an order, which is how it is told apart. */
export const ORDER_REASONS = {
  decommissioned: DECOMMISSIONED_REASON,
  archived: "An archived plan takes no orders",
  notCovered: "The plan does not cover the asset",
  closed: "The order is already closed",
} as const;

/** `record`: a maintenance already done, which is an order born closed. */
export type OrderAction = "open" | "record" | "complete" | "cancel";

const ACTIONS: Record<OrderAction, { failed: string; maybe: string }> = {
  open: { failed: "No se abrió la orden", maybe: "se abrió la orden" },
  record: {
    failed: "No se registró la mantención",
    maybe: "se registró la mantención",
  },
  complete: {
    failed: "No se marcó la orden como realizada",
    maybe: "la orden se marcó como realizada",
  },
  cancel: { failed: "No se anuló la orden", maybe: "la orden se anuló" },
};

/** Why an order is refused, when the API says it by its message. */
const REFUSED_ORDER: Record<string, string> = {
  [ORDER_REASONS.decommissioned]:
    "el activo está dado de baja y ya no tiene mantención.",
  [ORDER_REASONS.archived]: "el plan está archivado y no admite órdenes.",
  [ORDER_REASONS.notCovered]: "el plan no cubre este activo.",
  [ORDER_REASONS.closed]: "la orden ya estaba cerrada.",
};

/** What a person is told when an order cannot be opened, done or cancelled. */
export function orderProblem(error: unknown, action: OrderAction): SaveProblem {
  const { failed, maybe } = ACTIONS[action];
  if (error instanceof NotSent)
    return {
      message:
        error.cause === undefined
          ? `${failed}: la sesión cambió.`
          : `${failed}. ${serverProblem(error.cause)}`,
    };
  if (isUnconfirmed(error))
    return {
      message: `No se pudo confirmar que ${maybe}. ${serverProblem(error)}${
        // Sent again, an order opened is another order.
        action === "open" || action === "record"
          ? " Revise las órdenes antes de enviarla otra vez, para no duplicarla."
          : ""
      }`,
    };
  const status = error instanceof ApiError ? error.status : undefined;
  const reason = error instanceof ApiError ? error.reason : undefined;
  switch (status) {
    case 400:
      return {
        message: `${failed}: el servidor no aceptó los datos. Revise los campos e inténtelo de nuevo.`,
      };
    // Also what the API answers when it cannot look the membership up.
    case 403:
      return {
        message: `${failed}: su cuenta no tiene permiso para hacer cambios. Puede que su rol haya cambiado; si cree que es un error, inténtelo de nuevo.`,
      };
    case 404:
      return {
        message: `${failed}: ${
          action === "open" || action === "record"
            ? "el activo o el plan ya no existe."
            : "la orden ya no existe."
        }`,
      };
    case 409: {
      const why = REFUSED_ORDER[reason ?? ""];
      return {
        message: why
          ? `${failed}: ${why}`
          : `${failed}: el servidor lo rechazó. Actualice la página e inténtelo de nuevo.`,
      };
    }
    default:
      return { message: `No se pudo hacer el cambio. ${serverProblem(error)}` };
  }
}
