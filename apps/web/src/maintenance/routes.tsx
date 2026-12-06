import type { RouteObject } from "react-router";
import { ChecklistPage } from "./checklist-editor.tsx";
import { ChecklistsPage } from "./checklists-page.tsx";
import { MaintainersOnly } from "./maintainers-only.tsx";
import { MaintenanceLayout } from "./maintenance-layout.tsx";
import { MaintenancePage } from "./maintenance-page.tsx";
import { EditPlanPage, NewPlanPage } from "./plan-editor.tsx";
import { OrdersPage } from "./orders-page.tsx";
import { PlansPage } from "./plans-page.tsx";

/** The screens of maintenance, inside an organization. */
export const maintenanceRoutes: RouteObject[] = [
  {
    path: "mantenciones",
    Component: MaintenanceLayout,
    children: [
      { index: true, Component: MaintenancePage },
      { path: "ordenes", Component: OrdersPage },
      { path: "planes", Component: PlansPage },
      {
        Component: MaintainersOnly,
        children: [
          { path: "pautas", Component: ChecklistsPage },
          { path: "pautas/:categoryId", Component: ChecklistPage },
          { path: "planes/nuevo", Component: NewPlanPage },
          { path: "planes/:planId/editar", Component: EditPlanPage },
        ],
      },
    ],
  },
];
