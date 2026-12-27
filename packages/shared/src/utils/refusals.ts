// Why the API refuses, by the reason it gives, and what is said of each.

export const NOT_A_CART_REASON =
  "The asset cannot hold others: a cart is a Material Mayor asset in a place, not retired nor deleted";
export const NOT_CONTAINABLE_REASON =
  "An asset of Material Mayor cannot be inside a cart";
/**
 * The conflicts of a movement: their reasons are how the API tells them apart
 * (see the test that reads them from its source). The two of a cart are the
 * ones of any asset put inside one.
 */
export const MOVEMENT_CONFLICTS: Record<string, string> = {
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
  "The asset has moved since": "el activo tuvo otro movimiento mientras tanto.",
  [NOT_A_CART_REASON]:
    "el carro elegido no puede contener otros. Un carro es un activo de Material Mayor, en un lugar y sin baja.",
  [NOT_CONTAINABLE_REASON]:
    "un activo de Material Mayor no puede estar dentro de un carro.",
  // Not one a form can cause: it makes an operation for each request.
  "That operation was already used for another request":
    "ese envío ya se usó para otra solicitud. Cierre el formulario y empiece de nuevo.",
};

/** The conflict of a plan, of an order and of an inspection: it is retired. */
export const DECOMMISSIONED_REASON =
  "A decommissioned asset has no maintenance";

/** What the API says when it refuses a checklist or an inspection. */
export const INSPECTION_REASONS = {
  decommissioned: DECOMMISSIONED_REASON,
  noChecklist: "The category of the asset has no checklist",
  changed: "The checklist changed since it was read",
} as const;

export const INSPECTION_CONFLICTS: Readonly<Record<string, string>> = {
  [INSPECTION_REASONS.decommissioned]:
    "el activo está dado de baja y ya no se inspecciona.",
  [INSPECTION_REASONS.noChecklist]:
    "la categoría del activo ya no tiene pauta.",
  [INSPECTION_REASONS.changed]:
    "la pauta cambió mientras se completaba. Se cargó la nueva: complete la inspección otra vez.",
};

/**
 * Why something done without signal was not applied, as told afterwards, by the
 * reason the API keeps (see the web's test that reads them from its source).
 */
const LATE_REASONS: Record<string, string> = {
  "The asset has moved since":
    "El activo tuvo otro movimiento antes de que llegara este.",
  "Only an operative asset can be assigned": "El activo no estaba operativo.",
  "A cart cannot be assigned": "Un carro no se asigna a una persona.",
  "The asset is already assigned": "El activo ya estaba asignado.",
  "An inactive person cannot receive material": "La persona estaba inactiva.",
  "The asset is not assigned": "El activo no estaba asignado.",
  "A decommissioned asset cannot be transferred":
    "El activo estaba dado de baja y no se traslada.",
  "An assigned asset cannot be transferred until it is returned":
    "El activo estaba asignado y no se traslada hasta que vuelva.",
  "The asset is already there": "El activo ya estaba ahí.",
  [NOT_A_CART_REASON]: "El carro elegido no podía contener otros activos.",
  [NOT_CONTAINABLE_REASON]:
    "Un activo de Material Mayor no puede estar dentro de un carro.",
  "A decommissioned asset has no maintenance":
    "El activo estaba dado de baja y no se inspecciona.",
  "The category of the asset has no checklist":
    "La categoría del activo ya no tenía pauta.",
  "The checklist changed since it was read":
    "La pauta cambió antes de que llegara la inspección.",
  "The asset was not found": "El activo ya no existe.",
  "The person was not found": "La persona ya no existe.",
  "The place was not found": "El lugar ya no existe.",
  "The container was not found": "El carro ya no existe.",
};

export const lateReasonText = (reason: string) =>
  Object.hasOwn(LATE_REASONS, reason)
    ? LATE_REASONS[reason]
    : "El sistema no lo pudo aplicar.";
