// What a person is told when the inventory cannot be read or saved.
import { ApiError } from "../api/http.ts";
import { serverProblem } from "../session/messages.ts";
import { NotSent } from "../session/session.ts";
import { type LabelSelection, MAX_LABELS } from "./assets/labels.ts";
import type { MovementKind } from "./movements/movement.ts";

/** The kinds of record, as the API addresses them. */
export type Collection = "assets" | "categories" | "people" | "places";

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
  // The one other conflict is told apart by its reason, below.
  people: { field: "rut", message: "Ya hay una persona con ese RUT." },
};

/** The other conflict of a person: its reason is how the API tells them apart. */
const MEMBER_LINKED_REASON = "That member is already linked to another person";
const MEMBER_LINKED: SaveProblem = {
  field: "userId",
  message: "Esa cuenta ya está vinculada a otra persona.",
};

/** The one other conflict: its reason is how the API tells them apart. */
const CYCLE_REASON = "A place cannot be moved inside itself";
const CYCLE: SaveProblem = {
  field: "parentId",
  message:
    "Un lugar no puede quedar dentro de sí mismo ni de otro que está dentro de él.",
};

/** The conflict of an edit of an asset that was retired meanwhile. */
const RETIRED_REASON = "A decommissioned asset cannot be edited";
const RETIRED: SaveProblem = {
  message: "No se guardó: el activo está dado de baja y ya no se puede editar.",
};

/**
 * The conflicts of a cart and of what is inside it: their reasons are how the
 * API tells them apart (see the test that reads them from its source).
 */
const NOT_A_CART_REASON =
  "The asset cannot hold others: a cart is a Material Mayor asset in a place, not retired nor deleted";
const NOT_CONTAINABLE_REASON =
  "An asset of Material Mayor cannot be inside a cart";
const CART_KEEPS_GROUP_REASON = "A cart with contents must stay Material Mayor";
const CART_BAJA_REASON =
  "A cart with contents cannot be decommissioned until it is empty";
const CART_DELETE_REASON =
  "A cart with contents cannot be deleted until it is empty";
const GROUP_HAS_CONTENTS_REASON =
  "A category of assets inside carts cannot be Material Mayor";
const GROUP_HAS_CARTS_REASON =
  "A category of carts with contents must stay Material Mayor";

const CART_CONFLICTS: Record<string, SaveProblem> = {
  [NOT_A_CART_REASON]: {
    field: "containerId",
    message:
      "Ese activo no puede contener otros: un carro es un activo de Material Mayor, en un lugar y sin baja.",
  },
  [NOT_CONTAINABLE_REASON]: {
    field: "containerId",
    message: "Un activo de Material Mayor no puede estar dentro de un carro.",
  },
  [CART_KEEPS_GROUP_REASON]: {
    field: "categoryId",
    message:
      "Este carro tiene contenido: su categoría debe seguir siendo de Material Mayor.",
  },
  [GROUP_HAS_CONTENTS_REASON]: {
    field: "group",
    message:
      "Hay activos de esta categoría dentro de carros: no puede ser de Material Mayor.",
  },
  [GROUP_HAS_CARTS_REASON]: {
    field: "group",
    message:
      "Hay carros de esta categoría con contenido: debe seguir siendo de Material Mayor.",
  },
};

/**
 * What an assignment holds back elsewhere: a baja, a deletion, and what would
 * make what someone holds a cart. Their reasons are how the API tells them
 * apart (see the test that reads them from its source).
 */
const ASSIGNED_BAJA_REASON =
  "An assigned asset cannot be decommissioned until it is returned";
const HAS_MOVEMENTS_REASON =
  "An asset with movements cannot be deleted: it stays in the history";
const ASSIGNMENT_CONFLICTS: Record<string, SaveProblem> = {
  "An assigned asset cannot change to Material Mayor until it is returned": {
    field: "categoryId",
    message:
      "Este activo está asignado: devuélvalo antes de pasarlo a una categoría de Material Mayor.",
  },
  "A category of assigned assets cannot be Material Mayor": {
    field: "group",
    message:
      "Hay activos de esta categoría asignados a personas: no puede ser de Material Mayor.",
  },
};

/** What is said when what was asked of a cart waits for it to be emptied. */
const EMPTY_IT_FIRST =
  "el carro tiene contenido. Saque primero lo que hay dentro.";

const GONE: Record<Collection, string> = {
  assets:
    "No se guardó: el activo, su categoría, su lugar o su carro ya no existe.",
  categories: "No se guardó: la categoría ya no existe.",
  places: "No se guardó: el lugar, o el que lo contiene, ya no existe.",
  people:
    "No se guardó: la persona, o la cuenta que quiso vincular, ya no existe.",
};

const statusOf = (error: unknown) =>
  error instanceof ApiError ? error.status : undefined;

export const isNotFound = (error: unknown) => statusOf(error) === 404;

/**
 * Without an answer, or with a success that cannot be understood, the change
 * may have been made. A new QR code is judged more strictly (see isRefused):
 * guessing wrong there leaves a printed label that no longer works.
 */
function isUnconfirmed(error: unknown): boolean {
  const status = error instanceof ApiError ? error.status : undefined;
  return status === 200 || status === null || status === 502 || status === 504;
}

/**
 * The server answered that it did not make the change. A 408 is left out, as it
 * can come after the work was done.
 */
export function isRefused(error: unknown): boolean {
  const status = statusOf(error);
  return !!status && status >= 400 && status < 500 && status !== 408;
}

/**
 * What an edit of an asset says of the cart it is inside of: the edit has no
 * field for the cart (only a transfer moves it), so the message is on the
 * category, the one thing it could have changed to cause this.
 */
const IN_A_CART_WHEN_EDITED: SaveProblem = {
  field: "categoryId",
  message:
    "Este activo está dentro de un carro, y uno de Material Mayor no puede estar dentro de uno. Sáquelo primero con Trasladar, en la ficha del activo.",
};

/** `editing`: the record was being changed, not created. */
export function saveProblem(
  error: unknown,
  collection: Collection,
  editing = false,
): SaveProblem {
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
      if (error instanceof ApiError && error.reason === CYCLE_REASON)
        return CYCLE;
      if (
        collection === "people" &&
        error instanceof ApiError &&
        error.reason === MEMBER_LINKED_REASON
      )
        return MEMBER_LINKED;
      if (
        collection === "assets" &&
        error instanceof ApiError &&
        error.reason === RETIRED_REASON
      )
        return RETIRED;
      if (
        collection === "assets" &&
        editing &&
        error instanceof ApiError &&
        error.reason === NOT_CONTAINABLE_REASON
      )
        return IN_A_CART_WHEN_EDITED;
      if (
        (collection === "assets" || collection === "categories") &&
        error instanceof ApiError &&
        error.reason !== undefined &&
        Object.hasOwn(CART_CONFLICTS, error.reason)
      )
        return CART_CONFLICTS[error.reason];
      if (
        (collection === "assets" || collection === "categories") &&
        error instanceof ApiError &&
        error.reason !== undefined &&
        Object.hasOwn(ASSIGNMENT_CONFLICTS, error.reason)
      )
        return ASSIGNMENT_CONFLICTS[error.reason];
      return TAKEN[collection];
    default:
      return { message: `No se pudo guardar. ${serverProblem(error)}` };
  }
}

/** What is said when a new QR code was asked for and none was confirmed. */
export function qrProblem(error: unknown): string {
  const not = "No se generó un código nuevo";
  if (error instanceof NotSent)
    return error.cause === undefined
      ? `${not}: la sesión cambió.`
      : `${not}. ${serverProblem(error.cause)}`;
  // A new code takes effect at once, so anything short of a refusal leaves the
  // label in doubt.
  if (!isRefused(error))
    return `No se pudo confirmar que se generó un código nuevo. ${serverProblem(error)} Antes de usar la etiqueta, escanéela para comprobar que funciona.`;
  switch (statusOf(error)) {
    // Also what the API answers when it cannot look the membership up.
    case 403:
      return `${not}: su cuenta no tiene permiso para hacer cambios. Puede que su rol haya cambiado; si cree que es un error, inténtelo de nuevo.`;
    case 404:
      return `${not}: el activo ya no existe.`;
    // The one conflict of this change.
    case 409:
      return `${not}: el activo está dado de baja.`;
    default:
      return `No se pudo generar un código nuevo. ${serverProblem(error)}`;
  }
}

const FORBIDDEN =
  "su cuenta no tiene permiso para hacer cambios. Puede que su rol haya cambiado; si cree que es un error, inténtelo de nuevo.";

/** What is said when a baja was asked for and was not confirmed. */
export function decommissionProblem(error: unknown): string {
  const not = "No se registró la baja";
  if (error instanceof NotSent)
    return error.cause === undefined
      ? `${not}: la sesión cambió.`
      : `${not}. ${serverProblem(error.cause)}`;
  // A baja is for good, so anything short of a refusal leaves it in doubt.
  if (!isRefused(error))
    return `No se pudo confirmar que se registró la baja. ${serverProblem(error)} Antes de intentarlo de nuevo, revise si el activo figura dado de baja.`;
  switch (statusOf(error)) {
    case 400:
      return `${not}: el servidor no aceptó la fecha o el motivo. Revíselos e inténtelo de nuevo.`;
    // Also what the API answers when it cannot look the membership up.
    case 403:
      return `${not}: ${FORBIDDEN}`;
    case 404:
      return `${not}: el activo ya no existe.`;
    // Three conflicts: a cart that still holds something, an asset someone
    // holds, or an asset already retired.
    case 409:
      if (error instanceof ApiError && error.reason === CART_BAJA_REASON)
        return `${not}: ${EMPTY_IT_FIRST}`;
      return error instanceof ApiError && error.reason === ASSIGNED_BAJA_REASON
        ? `${not}: el activo está asignado. Devuélvalo primero.`
        : `${not}: el activo ya está dado de baja.`;
    default:
      return `No se pudo registrar la baja. ${serverProblem(error)}`;
  }
}

/**
 * The conflicts of a movement: their reasons are how the API tells them apart
 * (see the test that reads them from its source). The two of a cart are the
 * ones of any asset put inside one.
 */
const MOVEMENT_CONFLICTS: Record<string, string> = {
  "Only an operative asset can be assigned":
    "solo se puede asignar un activo operativo.",
  "A cart cannot be assigned": "un carro no se asigna a una persona.",
  "The asset is already assigned": "el activo ya está asignado.",
  "An inactive person cannot receive material":
    "esa persona está inactiva y no recibe material nuevo.",
  "The asset is not assigned": "el activo no está asignado.",
  "A decommissioned asset cannot be transferred":
    "el activo está dado de baja.",
  "An assigned asset cannot be transferred until it is returned":
    "el activo está asignado. Devuélvalo antes de trasladarlo.",
  "The asset is already there": "el activo ya está ahí.",
  [NOT_A_CART_REASON]:
    "el carro elegido no puede contener otros. Un carro es un activo de Material Mayor, en un lugar y sin baja.",
  [NOT_CONTAINABLE_REASON]:
    "un activo de Material Mayor no puede estar dentro de un carro.",
  // Not one a form can cause: it makes an operation for each request.
  "That operation was already used for another request":
    "ese envío ya se usó para otra solicitud. Cierre el formulario y empiece de nuevo.",
};

const MOVEMENT_NAMES: Record<MovementKind, string> = {
  assignment: "la asignación",
  return: "la devolución",
  transfer: "el traslado",
};

/** What is said when a movement was asked for and was not confirmed. */
export function movementProblem(error: unknown, kind: MovementKind): string {
  const thing = MOVEMENT_NAMES[kind];
  const not = `No se registró ${thing}`;
  if (error instanceof NotSent)
    return error.cause === undefined
      ? `${not}: la sesión cambió.`
      : `${not}. ${serverProblem(error.cause)}`;
  // The form keeps the operation of what it sent, so sending it again, with
  // nothing changed, records it once.
  if (!isRefused(error))
    return `No se pudo confirmar que se registró ${thing}. ${serverProblem(error)} Puede enviarlo de nuevo sin cambiar nada: no se registrará dos veces.`;
  switch (statusOf(error)) {
    case 400:
      // The day it is due is the one thing the form cannot be sure of: the
      // server counts days on its own clock.
      return kind === "assignment"
        ? `${not}: el servidor no aceptó los datos. Revíselos, y que la fecha de devolución no sea anterior a hoy, e inténtelo de nuevo.`
        : `${not}: el servidor no aceptó los datos. Revíselos e inténtelo de nuevo.`;
    // Also what the API answers when it cannot look the membership up.
    case 403:
      return `${not}: su cuenta no tiene permiso para registrar movimientos. Puede que su rol haya cambiado; si cree que es un error, inténtelo de nuevo.`;
    case 404:
      return kind === "assignment"
        ? `${not}: el activo o la persona ya no existe.`
        : `${not}: el activo, el lugar o el carro ya no existe.`;
    case 409: {
      const reason = error instanceof ApiError ? error.reason : undefined;
      return `${not}: ${
        reason !== undefined && Object.hasOwn(MOVEMENT_CONFLICTS, reason)
          ? MOVEMENT_CONFLICTS[reason]
          : "el activo cambió mientras tanto. Revise su ficha e inténtelo de nuevo."
      }`;
    }
    default:
      return `No se pudo registrar ${thing}. ${serverProblem(error)}`;
  }
}

/** What is said when a deletion was asked for and was not confirmed. */
export function deleteProblem(error: unknown): string {
  const not = "No se eliminó el activo";
  if (error instanceof NotSent)
    return error.cause === undefined
      ? `${not}: la sesión cambió.`
      : `${not}. ${serverProblem(error.cause)}`;
  if (!isRefused(error))
    return `No se pudo confirmar que se eliminó el activo. ${serverProblem(error)} Antes de intentarlo de nuevo, revise si sigue en la lista.`;
  switch (statusOf(error)) {
    case 403:
      return `${not}: ${FORBIDDEN}`;
    case 404:
      return `${not}: ya no existe.`;
    // Three conflicts: a cart that still holds something, an asset that has
    // movements, or an asset retired.
    case 409:
      if (error instanceof ApiError && error.reason === CART_DELETE_REASON)
        return `${not}: ${EMPTY_IT_FIRST}`;
      return error instanceof ApiError && error.reason === HAS_MOVEMENTS_REASON
        ? `${not}: tiene movimientos y se conserva en el historial. Si ya no está en servicio, dé de baja el activo.`
        : `${not}: está dado de baja y no se puede eliminar.`;
    default:
      return `No se pudo eliminar el activo. ${serverProblem(error)}`;
  }
}

/** The reasons of a photo's refusal that call for different words. */
const PHOTOS_FULL_REASON = "An asset can have at most 5 photos";
const FILE_TOO_LARGE_REASON = "The file is larger than 10 MB";
const IMAGE_TOO_LARGE_REASON = "The image is too large";

/** The refusal of a file too large to send, said without sending it. */
export const tooLargeToSend = () => new ApiError(413, FILE_TOO_LARGE_REASON);

export type PhotoChange = "add" | "main" | "remove";

const PHOTO_FAILED: Record<PhotoChange, { not: string; unsure: string }> = {
  add: {
    not: "No se agregó la fotografía",
    unsure: "No se pudo confirmar que se agregó la fotografía",
  },
  main: {
    not: "No se cambió la fotografía principal",
    unsure: "No se pudo confirmar que se cambió la fotografía principal",
  },
  remove: {
    not: "No se quitó la fotografía",
    unsure: "No se pudo confirmar que se quitó la fotografía",
  },
};

/** What is said when a change of photos was not confirmed. */
export function photoProblem(error: unknown, change: PhotoChange): string {
  const { not, unsure } = PHOTO_FAILED[change];
  if (error instanceof NotSent)
    return error.cause === undefined
      ? `${not}: la sesión cambió.`
      : `${not}. ${serverProblem(error.cause)}`;
  // The API's own: it is busy, or its storage or its machine failed.
  if (statusOf(error) === 503)
    return `${not}: el servidor no pudo atenderlo ahora. Espere unos segundos, revise las fotografías e inténtelo de nuevo.`;
  // Sending again could add the same photo twice.
  if (!isRefused(error))
    return `${unsure}. ${serverProblem(error)} Antes de intentarlo de nuevo, revise las fotografías.`;
  const reason = error instanceof ApiError ? error.reason : undefined;
  switch (statusOf(error)) {
    case 400:
      return `${not}: el archivo no se pudo leer como imagen.`;
    case 403:
      return `${not}: ${FORBIDDEN}`;
    case 404:
      return change === "add"
        ? `${not}: el activo ya no existe.`
        : `${not}: la fotografía o el activo ya no existe.`;
    // Two conflicts: no room for another, or an asset retired.
    case 409:
      return reason === PHOTOS_FULL_REASON
        ? `${not}: el activo ya tiene 5 fotografías, el máximo.`
        : `${not}: el activo está dado de baja.`;
    // Something in between may refuse a size too, and says no reason.
    case 413:
      if (reason === FILE_TOO_LARGE_REASON)
        return `${not}: el archivo pesa más de 10 MB.`;
      return reason === IMAGE_TOO_LARGE_REASON
        ? `${not}: la imagen tiene demasiados píxeles.`
        : `${not}: el archivo es demasiado grande para el servidor.`;
    case 415:
      return `${not}: solo se aceptan imágenes JPEG, PNG o WebP.`;
    case 429:
      return `${not}: usted ya tiene varias subidas en curso. Espere unos segundos e inténtelo de nuevo.`;
    default:
      return `${not}. ${serverProblem(error)}`;
  }
}

export function loadProblem(error: unknown): string {
  if (statusOf(error) === 403)
    return "El servidor no permitió ver esta información. Puede que su rol haya cambiado; inténtelo de nuevo.";
  return `No se pudo cargar. ${serverProblem(error)}`;
}

/**
 * Why a sheet of labels can be refused: the API's reasons are how its conflicts
 * are told apart (see the test that reads them from its source).
 */
const LABEL_CONFLICTS: Record<string, string> = {
  "A decommissioned asset has no label":
    "alguno de los activos elegidos está dado de baja.",
  "There are no assets to label": "no hay activos para etiquetar.",
  "A sheet can hold at most 500 labels":
    "una plancha admite hasta 500 etiquetas y aquí hay más.",
};
const LABELS_BUSY_REASON =
  "A label sheet is already being made; try again shortly";

/** Why this many cannot go in one document, when they cannot. */
export const tooManyLabels = (count: number) =>
  count > MAX_LABELS
    ? `Una plancha admite hasta ${MAX_LABELS} etiquetas: quite ${count - MAX_LABELS} de la selección.`
    : undefined;

const missing = (selection: LabelSelection) => {
  if ("placeId" in selection) return "el lugar ya no existe.";
  if ("containerId" in selection) return "el carro ya no existe.";
  return "alguno de los activos elegidos ya no existe.";
};

/** What is said when a sheet of labels was asked for and none came. */
export function labelProblem(
  error: unknown,
  selection: LabelSelection,
): string {
  const not = "No se generaron las etiquetas";
  if (error instanceof NotSent)
    return error.cause === undefined
      ? `${not}: la sesión cambió.`
      : `${not}. ${serverProblem(error.cause)}`;
  const reason = error instanceof ApiError ? (error.reason ?? "") : "";
  switch (statusOf(error)) {
    case 400:
      return `${not}: el servidor no aceptó la selección.`;
    // Also what the API answers when it cannot look the membership up.
    case 403:
      return `${not}: su cuenta no tiene permiso para generarlas. Puede que su rol haya cambiado; si cree que es un error, inténtelo de nuevo.`;
    case 404:
      return `${not}: ${missing(selection)}`;
    case 409:
      if (Object.hasOwn(LABEL_CONFLICTS, reason))
        return `${not}: ${LABEL_CONFLICTS[reason]}`;
      break;
    case 503:
      if (reason === LABELS_BUSY_REASON)
        return `${not}: se está generando otra plancha. Espere unos segundos e inténtelo de nuevo.`;
      break;
  }
  return `${not}. ${serverProblem(error)}`;
}
