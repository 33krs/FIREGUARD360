import { ApiError } from "../api/client.ts";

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

function serverProblem(error: unknown): string {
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
