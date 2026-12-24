import { useLocation } from "react-router";
import { LinkButton } from "../components/link-button.tsx";
import type { inventoryPaths } from "../inventory/paths.ts";

/** The screens of maintenance, under the section of the inventory's menu. */
export function MaintenanceNavigation({
  paths,
}: {
  paths: ReturnType<typeof inventoryPaths>;
}) {
  // `/organizaciones/:organizationId/mantenciones/<screen>`.
  const screen = useLocation().pathname.split("/")[4];
  const links = [
    {
      to: paths.maintenance,
      label: "Pendientes",
      current: screen === undefined,
    },
    { to: paths.orders, label: "Órdenes", current: screen === "ordenes" },
    { to: paths.plans, label: "Planes", current: screen === "planes" },
  ];
  return (
    <nav aria-label="Mantenciones">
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
