import { useLocation } from "react-router";
import { LinkButton } from "../components/link-button.tsx";
import type { inventoryPaths } from "../inventory/paths.ts";

/** The screens of maintenance, under the section of the inventory's menu. */
export function MaintenanceNavigation({
  paths,
  canMaintain,
}: {
  paths: ReturnType<typeof inventoryPaths>;
  /** The checklists are kept by whoever manages maintenance only. */
  canMaintain: boolean;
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
    ...(canMaintain
      ? [
          {
            to: paths.checklists,
            label: "Pautas",
            current: screen === "pautas",
          },
        ]
      : []),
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
