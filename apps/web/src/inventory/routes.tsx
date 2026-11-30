import type { RouteObject } from "react-router";
import { EditAssetPage, NewAssetPage } from "./assets/asset-editor-pages.tsx";
import { AssetPage } from "./assets/asset-page.tsx";
import { AssetsPage } from "./assets/assets-page.tsx";
import { CategoriesPage } from "./categories/categories-page.tsx";
import {
  EditCategoryPage,
  NewCategoryPage,
} from "./categories/category-editor.tsx";
import { ManagersOnly } from "./managers-only.tsx";
import { EditPlacePage, NewPlacePage } from "./places/place-editor.tsx";
import { PlacesPage } from "./places/places-page.tsx";

/** The screens inside an organization; see `paths` for their addresses. */
export const inventoryRoutes: RouteObject[] = [
  { index: true, Component: AssetsPage },
  { path: "activos/:assetId", Component: AssetPage },
  { path: "categorias", Component: CategoriesPage },
  { path: "lugares", Component: PlacesPage },
  {
    Component: ManagersOnly,
    children: [
      { path: "activos/nuevo", Component: NewAssetPage },
      { path: "activos/:assetId/editar", Component: EditAssetPage },
      { path: "categorias/nueva", Component: NewCategoryPage },
      { path: "categorias/:categoryId/editar", Component: EditCategoryPage },
      { path: "lugares/nuevo", Component: NewPlacePage },
      { path: "lugares/:placeId/editar", Component: EditPlacePage },
    ],
  },
];
