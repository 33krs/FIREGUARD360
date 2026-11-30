import { ApiError } from "../api/http.ts";

const UNREACHABLE =
  "No se pudo conectar con el servidor. Revise su conexión e inténtelo de nuevo.";
const BROKEN =
  "El servidor tuvo un problema. Inténtelo de nuevo en unos minutos.";

/** Null is no answer; anything that is not an `ApiError` is our own failure. */
const statusOf = (error: unknown) =>
  error instanceof ApiError ? error.status : 500;

export function serverProblem(error: unknown): string {
  const status = statusOf(error);
  // 502 and 504: a proxy answering for an API it cannot reach. A 503 is the
  // API's own, when it cannot check a session, so the connection is fine.
  return status === null || status === 502 || status === 504
    ? UNREACHABLE
    : BROKEN;
}

export function loginProblem(error: unknown): string {
  switch (statusOf(error)) {
    case 401:
      return "El correo o la contraseña no son correctos.";
    // Both the limit of requests and the block of an email.
    case 429:
      return "Demasiados intentos. Espere unos minutos e inténtelo de nuevo.";
    // The API only accepts requests from its public address.
    case 403:
      return "El servidor rechazó la solicitud. Compruebe que la dirección de esta página es la correcta.";
    default:
      return serverProblem(error);
  }
}

export const signOutProblem = (error: unknown) =>
  `No se pudo cerrar la sesión. ${serverProblem(error)}`;
