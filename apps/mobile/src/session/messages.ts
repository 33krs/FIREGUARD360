import { ApiError } from "../api/client.ts";

export const UNREACHABLE =
  "No se pudo conectar con el servidor. Revise su conexión e inténtelo de nuevo.";
export const SESSION_ENDED = "Su sesión terminó. Ingrese nuevamente.";
const BROKEN =
  "El servidor tuvo un problema. Inténtelo de nuevo en unos minutos.";

/** Worded as the web words it; anything that is not an `ApiError` is ours. */
export function signInProblem(error: unknown): string {
  switch (error instanceof ApiError ? error.status : 500) {
    case 401:
      return "El correo o la contraseña no son correctos.";
    // Both the limit of requests and the block of an email.
    case 429:
      return "Demasiados intentos. Espere unos minutos e inténtelo de nuevo.";
    case null:
    case 502:
    case 504:
      return UNREACHABLE;
    default:
      return BROKEN;
  }
}
