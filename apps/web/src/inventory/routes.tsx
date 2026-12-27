import type { RouteObject } from "react-router";
import { AlertsPage } from "../alerts/alerts-page.tsx";
import { maintenanceRoutes } from "../maintenance/routes.tsx";
import { EditAssetPage, NewAssetPage } from "./assets/asset-editor-pages.tsx";
import { AssetPage } from "./assets/asset-page.tsx";
import { ReportsPage } from "../reports/reports-page.tsx";
import { AssetsPage } from "./assets/assets-page.tsx";
import { CategoriesPage } from "./categories/categories-page.tsx";
import {
  EditCategoryPage,
  NewCategoryPage,
} from "./categories/category-editor.tsx";
import { DiscrepanciesPage } from "./discrepancies/discrepancies-page.tsx";
import { ImportPage } from "./imports/import-page.tsx";
import { ManagersOnly } from "./managers-only.tsx";
import { EditPersonPage, NewPersonPage } from "./people/person-editor.tsx";
import { PeoplePage } from "./people/people-page.tsx";
import { PersonPage } from "./people/person-page.tsx";
import { EditPlacePage, NewPlacePage } from "./places/place-editor.tsx";
import { PlacesPage } from "./places/places-page.tsx";

/** The screens inside an organization; see `paths` for their addresses. */
export const inventoryRoutes: RouteObject[] = [
  { index: true, Component: AssetsPage },
  { path: "activos/:assetId", Component: AssetPage },
  { path: "categorias", Component: CategoriesPage },
  { path: "lugares", Component: PlacesPage },
  { path: "personas", Component: PeoplePage },
  { path: "personas/:personId", Component: PersonPage },
  { path: "avisos", Component: AlertsPage },
  { path: "reportes", Component: ReportsPage },
  ...maintenanceRoutes,
  {
    Component: ManagersOnly,
    children: [
      { path: "por-revisar", Component: DiscrepanciesPage },
      { path: "activos/nuevo", Component: NewAssetPage },
      { path: "activos/importar", Component: ImportPage },
      { path: "activos/:assetId/editar", Component: EditAssetPage },
      { path: "categorias/nueva", Component: NewCategoryPage },
      { path: "categorias/:categoryId/editar", Component: EditCategoryPage },
      { path: "lugares/nuevo", Component: NewPlacePage },
      { path: "lugares/:placeId/editar", Component: EditPlacePage },
      { path: "personas/nueva", Component: NewPersonPage },
      { path: "personas/:personId/editar", Component: EditPersonPage },
    ],
  },
];
