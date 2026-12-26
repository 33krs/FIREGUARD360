import {
  canManageInventory,
  canRecordInspections,
  canRecordMovements,
} from "@fireguard/shared";
import type { Organization } from "../session/session.ts";

export { canManageInventory, canRecordInspections, canRecordMovements };

const ROLE_LABELS = new Map([
  ["Consulta", "Consulta"],
  ["Operador", "Operador"],
  ["EncargadoMaterial", "Encargado de material"],
  ["Administrador", "Administrador"],
]);

/**
 * The roles the API grants `maintenance:manage`: plans, work orders and the
 * checklists of inspection. It decides, this only offers.
 */
export const canManageMaintenance = (role: string) => canManageInventory(role);

/**
 * Only the administrator may read the members (`users:manage`), so only they
 * are offered to link a person with one; the API decides, this only offers.
 */
export const canLinkMembers = (role: string) => role === "Administrador";

export const canErasePeople = (role: string) => role === "Administrador";

/** A role the web does not know yet is shown as the API names it. */
export const roleLabel = (role: string) => ROLE_LABELS.get(role) ?? role;

export const organizationPath = (organizationId: string) =>
  `/organizaciones/${organizationId}`;

/** The organization to open without asking, when there is just one. */
export const onlyOrganization = (organizations: Organization[]) =>
  organizations.length === 1 ? organizations[0] : null;

export const findOrganization = (
  organizations: Organization[],
  organizationId: string | undefined,
) => organizations.find(({ id }) => id === organizationId?.toLowerCase());
