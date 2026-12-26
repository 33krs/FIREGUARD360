import { organizationPath } from "../organizations/organizations.ts";

/** The addresses of an organization's inventory, in Spanish like the rest. */
export function inventoryPaths(organizationId: string) {
  const assets = organizationPath(organizationId);
  const categories = `${assets}/categorias`;
  const places = `${assets}/lugares`;
  const people = `${assets}/personas`;
  const maintenance = `${assets}/mantenciones`;
  const plans = `${maintenance}/planes`;
  return {
    assets,
    alerts: `${assets}/avisos`,
    reports: `${assets}/reportes`,
    discrepancies: `${assets}/por-revisar`,
    newAsset: `${assets}/activos/nuevo`,
    importAssets: `${assets}/activos/importar`,
    asset: (id: string) => `${assets}/activos/${id}`,
    editAsset: (id: string) => `${assets}/activos/${id}/editar`,
    categories,
    newCategory: `${categories}/nueva`,
    editCategory: (id: string) => `${categories}/${id}/editar`,
    places,
    newPlace: `${places}/nuevo`,
    newPlaceInside: (id: string) => `${places}/nuevo?dentro=${id}`,
    editPlace: (id: string) => `${places}/${id}/editar`,
    people,
    person: (id: string) => `${people}/${id}`,
    newPerson: `${people}/nueva`,
    editPerson: (id: string) => `${people}/${id}/editar`,
    maintenance,
    plans,
    newPlan: `${plans}/nuevo`,
    /** A plan of this asset alone, rather than of a category. */
    newPlanFor: (assetId: string) => `${plans}/nuevo?activo=${assetId}`,
    editPlan: (id: string) => `${plans}/${id}/editar`,
    checklists: `${maintenance}/pautas`,
    checklistOf: (categoryId: string) => `${maintenance}/pautas/${categoryId}`,
    orders: `${maintenance}/ordenes`,
    ordersOf: (assetId: string) => `${maintenance}/ordenes?activo=${assetId}`,
  };
}
