import {
  INSPECTION_CONFLICTS,
  MOVEMENT_CONFLICTS,
  answerText,
  formatDay,
  lateReasonText,
  type Answer,
  type Inspection,
  type Movement,
  type MovementKind,
} from "@fireguard/shared";
import { ApiError } from "../api/client.ts";
import type { Action, ActionKind } from "../offline/queue.ts";
import type { Outcome } from "../offline/sender.ts";

export const UNREACHABLE =
  "No se pudo conectar con el servidor. Revise su conexión e inténtelo de nuevo.";
export const SESSION_ENDED = "Su sesión terminó. Ingrese nuevamente.";
const NOT_KEPT =
  "No se pudo guardar la sesión en este teléfono. Inténtelo de nuevo.";
const BROKEN =
  "El servidor tuvo un problema. Inténtelo de nuevo en unos minutos.";

/** Worded as the web words it. */
export function signInProblem(error: unknown): string {
  // What did not come from the server happened on the phone, keeping the token.
  if (!(error instanceof ApiError)) return NOT_KEPT;
  switch (error.status) {
    case 401:
      return "El correo o la contraseña no son correctos.";
    // Both the limit of requests and the block of an email.
    case 429:
      return "Demasiados intentos. Espere unos minutos e inténtelo de nuevo.";
    default:
      return serverProblem(error);
  }
}

const statusOf = (error: unknown) =>
  error instanceof ApiError ? error.status : 500;

export function serverProblem(error: unknown): string {
  switch (statusOf(error)) {
    case null:
    case 502:
    case 504:
      return UNREACHABLE;
    default:
      return BROKEN;
  }
}

/** Why a scanned label did not open. */
export const scanProblem = (error: unknown) =>
  statusOf(error) === 404
    ? "No se encontró ningún activo con este código QR."
    : serverProblem(error);

/** Why the sheet of an asset could not be shown. */
export const sheetProblem = (error: unknown) =>
  statusOf(error) === 404 ? "No se encontró el activo." : serverProblem(error);

/** How a change is told when it was not made, or may not have been. */
interface Wording {
  /** What was not done, said first. */
  failed: string;
  /** What may have been done, after "No se pudo confirmar que". */
  maybe: string;
  /** Said after an answer that never came, as sending again records once. */
  advice: string;
  unable: string;
  missing: string;
  refused: string;
  /** What the account may not do. */
  forbidden: string;
  conflicts: Readonly<Record<string, string>>;
  changed: string;
}

/** Worded as the web words it. */
function changeProblem(error: unknown, wording: Wording): string {
  const { failed, maybe, advice, unable } = wording;
  const status = statusOf(error);
  // Only a refusal says that nothing was recorded. A 408 is not one, as it can
  // come after the work was done.
  if (status === null || status < 400 || status >= 500 || status === 408)
    return `No se pudo confirmar que ${maybe}. ${serverProblem(error)} ${advice}`;
  switch (status) {
    case 400:
      return `${failed}: ${wording.refused}`;
    // Also what the API answers when it cannot look the membership up.
    case 403:
      return `${failed}: su cuenta no tiene permiso para ${wording.forbidden}. Puede que su rol haya cambiado; si cree que es un error, inténtelo de nuevo.`;
    case 404:
      return `${failed}: ${wording.missing}`;
    case 409: {
      const reason = error instanceof ApiError ? (error.reason ?? "") : "";
      return `${failed}: ${
        Object.hasOwn(wording.conflicts, reason)
          ? wording.conflicts[reason]
          : wording.changed
      }`;
    }
    default:
      return `${unable}. ${serverProblem(error)}`;
  }
}

/** Why an assignment or a return was not recorded. */
export function movementProblem(
  error: unknown,
  kind: Exclude<MovementKind, "transfer">,
): string {
  const assignment = kind === "assignment";
  const thing = assignment ? "la asignación" : "la devolución";
  const sent = "el servidor no aceptó los datos. Revíselos";
  return changeProblem(error, {
    failed: `No se registró ${thing}`,
    maybe: `se registró ${thing}`,
    advice:
      "Puede enviarlo de nuevo sin cambiar nada: no se registrará dos veces.",
    unable: `No se pudo registrar ${thing}`,
    missing: assignment
      ? "el activo o la persona ya no existe."
      : "el activo, el lugar o el carro ya no existe.",
    // The day it is due is counted by the server on its own clock.
    refused: assignment
      ? `${sent}, y que la fecha de devolución no sea anterior a hoy, e inténtelo de nuevo.`
      : `${sent} e inténtelo de nuevo.`,
    forbidden: "registrar movimientos",
    conflicts: MOVEMENT_CONFLICTS,
    changed:
      "el activo cambió mientras tanto. Revise su ficha e inténtelo de nuevo.",
  });
}

/** Why an inspection was not recorded. */
export const inspectionProblem = (error: unknown) =>
  changeProblem(error, {
    failed: "No se registró la inspección",
    maybe: "se registró la inspección",
    advice:
      "Puede enviarla de nuevo sin cambiar nada: no se registrará dos veces.",
    unable: "No se pudo registrar la inspección",
    missing: "el activo ya no existe.",
    refused:
      "el servidor no aceptó los datos. Revise los campos e inténtelo de nuevo.",
    forbidden: "hacer cambios",
    conflicts: INSPECTION_CONFLICTS,
    changed: "el servidor la rechazó. Vuelva a la ficha e inténtelo de nuevo.",
  });

export const ACTION_NAMES: Record<ActionKind, string> = {
  assignment: "Asignación",
  return: "Devolución",
  inspection: "Inspección",
};

const records = (count: number) =>
  count === 1 ? "1 registro" : `${count} registros`;

export const unsentSaid = (count: number) => `${records(count)} sin enviar`;

/** What reminding on this phone does, on or off. */
export const remindingSaid = (on: boolean) =>
  `${
    on ? "Este teléfono le avisa" : "Este teléfono puede avisarle"
  } a las 09:00 de los vencimientos (30, 15 y 7 días antes, y al día siguiente de vencer) y de los préstamos atrasados, según la última copia.`;

/** What is said of one still to be sent. */
export function waitingSaid({ stuck }: Pick<Action, "stuck">): string {
  if (!stuck) return "Sin enviar.";
  const why =
    stuck === 500
      ? "el servidor no pudo procesarlo"
      : "no se pudo leer la respuesta del servidor";
  return `Sin enviar: ${why}. Se volverá a intentar. Si sigue igual, puede descartarlo.`;
}

export const notAppliedSaid = (count: number) =>
  count === 1
    ? "1 registro no se aplicó"
    : `${count} registros no se aplicaron`;

/** What is said once a form is done with: recorded, or kept for later. */
export function outcomeSaid(
  outcome: Outcome,
  recorded: (value: Movement | Inspection) => string,
): string {
  switch (outcome.status) {
    case "sent":
      return recorded(outcome.value);
    case "waiting":
      return "Quedó guardado en este teléfono. Se enviará cuando haya conexión con el servidor.";
    case "review":
      return "No se pudo aplicar y quedó para revisión en la web.";
  }
}

/** Why something recorded on the phone was not applied. */
export function actionProblem({
  status,
  refusal,
}: Pick<Action, "status" | "refusal">): string {
  if (!refusal) return "";
  const reason = refusal.reason ?? "";
  if (status === "review")
    return `${
      refusal.status === 404
        ? "El activo u otro dato del registro ya no existe."
        : lateReasonText(reason)
    } Quedó para revisión en la web.`;
  if (reason === "too-old")
    return "No se envió: pasaron más de 30 días sin poder enviarlo.";
  const why =
    refusal.status === 403
      ? "Su cuenta no tiene permiso para registrarlo."
      : refusal.status === 404
        ? "Ya no existe en el servidor."
        : refusal.status === 409
          ? lateReasonText(reason)
          : "El servidor no aceptó los datos.";
  return `No se registró. ${why}`;
}

/** What a form asked, in words, to tell it or to record it again. */
export function askedSaid(
  { kind, body, items }: Pick<Action, "kind" | "body" | "items">,
  names: Record<string, string>,
): string[] {
  const text = (field: string) =>
    typeof body[field] === "string" ? body[field] : "";
  const named = (field: string, otherwise: string) =>
    names[text(field)] ?? otherwise;
  const lines: string[] = [];
  if (kind === "assignment") {
    lines.push(
      `Para ${named("personId", "una persona sin nombre disponible")}`,
    );
    if (text("dueOn")) lines.push(`Devolver el ${formatDay(text("dueOn"))}`);
  }
  if (kind === "return")
    lines.push(
      text("containerId")
        ? `Queda dentro de ${named("containerId", "un carro")}`
        : text("placeId")
          ? `Queda en ${named("placeId", "otro lugar")}`
          : "Queda donde estaba",
    );
  if (text("note")) lines.push(`Nota: ${text("note")}`);
  const results = Array.isArray(body.results)
    ? (body.results as { answer: Answer; note?: string }[])
    : [];
  results.forEach(({ answer, note }, index) =>
    lines.push(
      `${items?.[index] ?? `Ítem ${index + 1}`}: ${answerText(answer)}${note ? `. ${note}` : ""}`,
    ),
  );
  return lines;
}
