import type { Organization } from "../session/session.ts";

const ROLE_LABELS = new Map([
  ["Consulta", "Consulta"],
  ["Operador", "Operador"],
  ["EncargadoMaterial", "Encargado de material"],
  ["Administrador", "Administrador"],
]);

/** The roles the API grants `inventory:manage`; it decides, this only offers. */
const INVENTORY_MANAGERS = new Set(["Administrador", "EncargadoMaterial"]);

export const canManageInventory = (role: string) =>
  INVENTORY_MANAGERS.has(role);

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
