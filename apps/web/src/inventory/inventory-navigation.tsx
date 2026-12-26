import { useLocation } from "react-router";
import { LinkButton } from "../components/link-button.tsx";
import type { inventoryPaths } from "./paths.ts";

export function InventoryNavigation({
  paths,
  canManage,
}: {
  paths: ReturnType<typeof inventoryPaths>;
  /** Only who manages the inventory reviews what could not be applied. */
  canManage: boolean;
}) {
  // `/organizaciones/:organizationId/<section>`; assets have the rest.
  const section = useLocation().pathname.split("/")[3];
  const other =
    section === "categorias" ||
    section === "lugares" ||
    section === "personas" ||
    section === "avisos" ||
    section === "reportes" ||
    section === "por-revisar" ||
    section === "mantenciones";
  const links = [
    { to: paths.assets, label: "Activos", current: !other },
    {
      to: paths.categories,
      label: "Categorías",
      current: section === "categorias",
    },
    { to: paths.places, label: "Lugares", current: section === "lugares" },
    { to: paths.people, label: "Personas", current: section === "personas" },
    {
      to: paths.maintenance,
      label: "Mantenciones",
      current: section === "mantenciones",
    },
    { to: paths.alerts, label: "Avisos", current: section === "avisos" },
    { to: paths.reports, label: "Reportes", current: section === "reportes" },
  ];
  if (canManage)
    links.push({
      to: paths.discrepancies,
      label: "Por revisar",
      current: section === "por-revisar",
    });
  return (
    <nav aria-label="Inventario">
      <ul className="flex flex-wrap gap-2">
        {links.map(({ to, label, current }) => (
          <li key={to}>
            <LinkButton
              to={to}
              variant={current ? "default" : "outline"}
              aria-current={current ? "page" : undefined}
            >
              {label}
            </LinkButton>
          </li>
        ))}
      </ul>
    </nav>
  );
}
