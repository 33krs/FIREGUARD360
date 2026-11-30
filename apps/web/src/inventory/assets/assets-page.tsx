import { useQuery } from "@tanstack/react-query";
import { LinkButton } from "../../components/link-button.tsx";
import { useOrganization } from "../../organizations/organization-layout.tsx";
import {
  assetsQuery,
  categoriesQuery,
  placesQuery,
} from "../inventory-store.ts";
import { LoadProblem, Pending } from "../load-state.tsx";
import { PageHeading } from "../page.tsx";
import { placeEntries } from "../places/place.ts";
import { LIST_LIMIT } from "./asset.ts";
import { AssetTable } from "./asset-table.tsx";

/** The home of an organization. */
export function AssetsPage() {
  const { organization, canManage, paths } = useOrganization();
  const assets = useQuery(assetsQuery(organization.id));
  const categories = useQuery(categoriesQuery(organization.id));
  const places = useQuery(placesQuery(organization.id));
  const queries = [assets, categories, places];
  return (
    <>
      <PageHeading title="Activos">
        {canManage && <LinkButton to={paths.newAsset}>Nuevo activo</LinkButton>}
      </PageHeading>
      {assets.data && categories.data && places.data ? (
        <>
          <LoadProblem queries={queries} />
          {assets.data.length >= LIST_LIMIT && (
            <p className="text-sm text-muted-foreground">
              Se muestran los {LIST_LIMIT} activos más recientes. Si hay más, no
              aparecen en esta lista.
            </p>
          )}
          {assets.data.length ? (
            <AssetTable
              assets={assets.data}
              categories={
                new Map(categories.data.map(({ id, name }) => [id, name]))
              }
              places={
                new Map(
                  placeEntries(places.data).map(({ id, path }) => [id, path]),
                )
              }
              to={paths.asset}
            />
          ) : (
            <p>Todavía no hay activos.</p>
          )}
        </>
      ) : (
        <Pending queries={queries} />
      )}
    </>
  );
}
