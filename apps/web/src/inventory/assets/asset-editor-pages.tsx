import { useQuery } from "@tanstack/react-query";
import { useParams } from "react-router";
import { LinkButton } from "../../components/link-button.tsx";
import { useOrganization } from "../../organizations/organization-layout.tsx";
import { cartCategoryIds } from "../categories/category.ts";
import {
  assetQuery,
  cartsQuery,
  categoriesQuery,
  placesQuery,
} from "../inventory-store.ts";
import { LoadProblem, Pending } from "../load-state.tsx";
import { isNotFound } from "../messages.ts";
import { PageHeading, Unavailable } from "../page.tsx";
import { AssetEditor } from "./asset-editor.tsx";

export function NewAssetPage() {
  const { organization, paths } = useOrganization();
  const categories = useQuery(categoriesQuery(organization.id));
  const places = useQuery(placesQuery(organization.id));
  const carts = useQuery({
    ...cartsQuery(organization.id, cartCategoryIds(categories.data ?? [])),
    enabled: !!categories.data,
  });
  const queries = [categories, places, carts];
  return (
    <>
      <PageHeading title="Nuevo activo" />
      {!categories.data || !places.data || !carts.data ? (
        <Pending queries={queries} />
      ) : !places.data.length ? (
        // An asset is always somewhere.
        <>
          <p>Todavía no hay lugares. Cree uno antes de registrar un activo.</p>
          <LinkButton to={paths.newPlace} className="self-start">
            Nuevo lugar
          </LinkButton>
        </>
      ) : !categories.data.length ? (
        <>
          <p>
            Todavía no hay categorías. Cree una antes de registrar un activo.
          </p>
          <LinkButton to={paths.newCategory} className="self-start">
            Nueva categoría
          </LinkButton>
        </>
      ) : (
        <>
          <LoadProblem queries={queries} />
          <AssetEditor
            categories={categories.data}
            places={places.data}
            carts={carts.data}
          />
        </>
      )}
    </>
  );
}

export function EditAssetPage() {
  const { assetId = "" } = useParams();
  const { organization, paths } = useOrganization();
  // A form starts from what the server holds now, not from what was read before.
  const fresh = { refetchOnMount: "always" } as const;
  const asset = useQuery({
    ...assetQuery(organization.id, assetId),
    ...fresh,
  });
  const categories = useQuery({
    ...categoriesQuery(organization.id),
    ...fresh,
  });
  const places = useQuery({ ...placesQuery(organization.id), ...fresh });
  const carts = useQuery({
    ...cartsQuery(organization.id, cartCategoryIds(categories.data ?? [])),
    ...fresh,
    enabled: !!categories.data,
  });
  const queries = [asset, categories, places, carts];

  if (!asset.data && isNotFound(asset.error))
    return (
      <Unavailable
        title="Activo no encontrado"
        message="No se encontró el activo."
        to={paths.assets}
        back="Volver a Activos"
      />
    );
  if (asset.data?.state === "DE_BAJA")
    return (
      <Unavailable
        title="Editar activo"
        message="Este activo está dado de baja y ya no se puede editar."
        to={paths.asset(asset.data.id)}
        back="Ver el activo"
      />
    );
  const ready = queries.every((query) => query.isFetchedAfterMount);
  return (
    <>
      <PageHeading title="Editar activo" />
      {ready && asset.data && categories.data && places.data && carts.data ? (
        <>
          <LoadProblem queries={queries} />
          <AssetEditor
            asset={asset.data}
            categories={categories.data}
            places={places.data}
            carts={carts.data}
          />
        </>
      ) : (
        <Pending queries={queries} />
      )}
    </>
  );
}
