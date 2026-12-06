// What a person is told when maintenance cannot be saved or read. The API's
// reasons are how its conflicts are told apart (see the tests that read them
// from its source).
import { ApiError } from "../api/http.ts";
import { isUnconfirmed, type SaveProblem } from "../inventory/messages.ts";
import { NotSent } from "../session/session.ts";
import { serverProblem } from "../session/messages.ts";

/** The conflict of a plan, of an order and of an inspection: it is retired. */
export const DECOMMISSIONED_REASON =
  "A decommissioned asset has no maintenance";

/** How a change is told when it is not made: the words of one kind of change. */
interface Wording {
  /** What was not done, said first: "No se guardó". */
  failed: string;
  /** What may have been done, after "No se pudo confirmar que". */
  maybe: string;
  /** What was not possible when it was never known: "No se pudo guardar". */
  unable: string;
  /** What no longer exists, said after a 404. */
  missing: string;
  /** Why the API refused, by the message it gives, and what to say of it. */
  conflicts?: Readonly<Record<string, string>>;
  /** Said after an answer that never came, for what sending again does. */
  advice?: string;
}

/**
 * What a person is told of a change that was not made, or that may not have
 * been. Every message is for a person: none carries what the API said.
 */
function problemOf(error: unknown, wording: Wording): SaveProblem {
  const { failed, maybe, unable, missing, conflicts = {}, advice } = wording;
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
        advice ? ` ${advice}` : ""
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
      return { message: `${failed}: ${missing}` };
    case 409: {
      const why = conflicts[reason ?? ""];
      return {
        message: why
          ? `${failed}: ${why}`
          : `${failed}: el servidor lo rechazó. Actualice la página e inténtelo de nuevo.`,
      };
    }
    default:
      return { message: `${unable}. ${serverProblem(error)}` };
  }
}

/** `editing`: the plan was being changed, not created. */
export const planProblem = (error: unknown, editing = false) =>
  problemOf(error, {
    failed: "No se guardó",
    maybe: "se guardó",
    unable: "No se pudo guardar",
    missing: editing
      ? "el plan ya no existe."
      : "la categoría o el activo ya no existe.",
    conflicts: {
      [DECOMMISSIONED_REASON]:
        "el activo está dado de baja y ya no tiene mantención.",
    },
  });

/** What the API says when it refuses an order, which is how it is told apart. */
export const ORDER_REASONS = {
  decommissioned: DECOMMISSIONED_REASON,
  archived: "An archived plan takes no orders",
  notCovered: "The plan does not cover the asset",
  closed: "The order is already closed",
} as const;

/** `record`: a maintenance already done, which is an order born closed. */
export type OrderAction = "open" | "record" | "complete" | "cancel";

const ORDER_CONFLICTS = {
  [ORDER_REASONS.decommissioned]:
    "el activo está dado de baja y ya no tiene mantención.",
  [ORDER_REASONS.archived]: "el plan está archivado y no admite órdenes.",
  [ORDER_REASONS.notCovered]: "el plan no cubre este activo.",
  [ORDER_REASONS.closed]: "la orden ya estaba cerrada.",
};

/** Sent again, an order made is another order. */
const DUPLICATES =
  "Revise las órdenes antes de enviarla otra vez, para no duplicarla.";

const ORDER_WORDING: Record<OrderAction, Wording> = {
  open: {
    failed: "No se abrió la orden",
    maybe: "se abrió la orden",
    unable: "No se pudo hacer el cambio",
    missing: "el activo o el plan ya no existe.",
    advice: DUPLICATES,
  },
  record: {
    failed: "No se registró la mantención",
    maybe: "se registró la mantención",
    unable: "No se pudo hacer el cambio",
    missing: "el activo o el plan ya no existe.",
    advice: DUPLICATES,
  },
  complete: {
    failed: "No se marcó la orden como realizada",
    maybe: "la orden se marcó como realizada",
    unable: "No se pudo hacer el cambio",
    missing: "la orden ya no existe.",
  },
  cancel: {
    failed: "No se anuló la orden",
    maybe: "la orden se anuló",
    unable: "No se pudo hacer el cambio",
    missing: "la orden ya no existe.",
  },
};

/** What a person is told when an order cannot be opened, done or cancelled. */
export const orderProblem = (error: unknown, action: OrderAction) =>
  problemOf(error, { ...ORDER_WORDING[action], conflicts: ORDER_CONFLICTS });

/** What the API says when it refuses a checklist or an inspection. */
export const INSPECTION_REASONS = {
  decommissioned: DECOMMISSIONED_REASON,
  noChecklist: "The category of the asset has no checklist",
  changed: "The checklist changed since it was read",
} as const;

/** What a person is told when a checklist cannot be saved. */
export const checklistProblem = (error: unknown) =>
  problemOf(error, {
    failed: "No se guardó la pauta",
    maybe: "se guardó la pauta",
    unable: "No se pudo guardar la pauta",
    missing: "la categoría ya no existe.",
  });

/** What a person is told when an inspection cannot be recorded. */
export const inspectionProblem = (error: unknown) =>
  problemOf(error, {
    failed: "No se registró la inspección",
    maybe: "se registró la inspección",
    unable: "No se pudo registrar la inspección",
    missing: "el activo ya no existe.",
    conflicts: {
      [INSPECTION_REASONS.decommissioned]:
        "el activo está dado de baja y ya no se inspecciona.",
      [INSPECTION_REASONS.noChecklist]:
        "la categoría del activo ya no tiene pauta.",
      [INSPECTION_REASONS.changed]:
        "la pauta cambió mientras se completaba. Se cargó la nueva: complete la inspección otra vez.",
    },
    // The operation is recorded once, however many times it is sent.
    advice:
      "Puede enviarla de nuevo sin cambiar nada: no se registrará dos veces.",
  });
