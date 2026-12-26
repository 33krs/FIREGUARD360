// What each role is offered; the API decides.

/** The roles the API grants `inventory:manage`; it decides, this only offers. */
const INVENTORY_MANAGERS = new Set(["Administrador", "EncargadoMaterial"]);

export const canManageInventory = (role: string) =>
  INVENTORY_MANAGERS.has(role);

/**
 * The roles the API grants `inspection:record`: whoever manages maintenance,
 * and the operator, who inspects without keeping the checklists. It decides,
 * this only offers.
 */
export const canRecordInspections = (role: string) =>
  INVENTORY_MANAGERS.has(role) || role === "Operador";

/**
 * The roles the API grants `movement:record`: whoever manages the inventory,
 * and the operator, who records movements without editing. It decides, this
 * only offers.
 */
const MOVEMENT_RECORDERS = new Set([...INVENTORY_MANAGERS, "Operador"]);

export const canRecordMovements = (role: string) =>
  MOVEMENT_RECORDERS.has(role);
