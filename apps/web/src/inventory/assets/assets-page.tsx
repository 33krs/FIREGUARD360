import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { useSearchParams } from "react-router";
import { Button } from "#components/ui/button";
import { LinkButton } from "../../components/link-button.tsx";
import { useOrganization } from "../../organizations/organization-layout.tsx";
import {
  assetListQuery,
  categoriesQuery,
  placesQuery,
} from "../inventory-store.ts";
import { LoadProblem, Pending } from "../load-state.tsx";
import { PageHeading } from "../page.tsx";
import { placeEntries } from "../places/place.ts";
import { AssetFilterForm } from "./asset-filters.tsx";
import {
  addressOf,
  hasFilters,
  readFilters,
  searchProblem,
  type AssetFilters,
} from "./asset-list.ts";
import { AssetTable } from "./asset-table.tsx";

/** How many assets are shown, and whether there are more. */
const summary = (shown: number, more: boolean) =>
  more
    ? `Se muestran ${shown} activos; hay más.`
    : `${shown} ${shown === 1 ? "activo" : "activos"}.`;

/** The home of an organization. */
export function AssetsPage() {
  const { organization, canManage, paths } = useOrganization();
  const [params, setParams] = useSearchParams();
  const filters = readFilters(params);
  // A search the API would refuse is said, and not asked.
  const problem = searchProblem(filters.search);
  const assets = useInfiniteQuery({
    ...assetListQuery(organization.id, filters),
    enabled: !problem,
  });
  const categories = useQuery(categoriesQuery(organization.id));
  const places = useQuery(placesQuery(organization.id));

  function search(next: AssetFilters) {
    const address = addressOf(next).toString();
    // The same search again reads the list again.
    if (address === addressOf(filters).toString()) void assets.refetch();
    else setParams(address);
  }

  const rows = assets.data?.pages.flatMap((page) => page.assets);
  // What went wrong while reading one more page is tried again as that page.
  const reading = assets.isFetchNextPageError
    ? { ...assets, refetch: assets.fetchNextPage }
    : assets;
  return (
    <>
      <PageHeading title="Activos">
        {canManage && <LinkButton to={paths.newAsset}>Nuevo activo</LinkButton>}
      </PageHeading>
      {categories.data && places.data ? (
        <>
          <AssetFilterForm
            filters={filters}
            problem={problem}
            categories={categories.data}
            places={places.data}
            clear={paths.assets}
            onSearch={search}
          />
          <LoadProblem queries={[categories, places]} />
          {!problem &&
            (rows ? (
              <>
                <LoadProblem queries={[reading]} />
                {rows.length ? (
                  <>
                    <p role="status" className="text-sm text-muted-foreground">
                      {summary(rows.length, assets.hasNextPage)}
                    </p>
                    <AssetTable
                      assets={rows}
                      categories={
                        new Map(
                          categories.data.map(({ id, name }) => [id, name]),
                        )
                      }
                      places={
                        new Map(
                          placeEntries(places.data).map(({ id, path }) => [
                            id,
                            path,
                          ]),
                        )
                      }
                      to={paths.asset}
                    />
                    {assets.hasNextPage && !assets.isFetchNextPageError && (
                      <Button
                        variant="outline"
                        className="h-10 self-start"
                        onClick={() => void assets.fetchNextPage()}
                        disabled={assets.isFetchingNextPage}
                        focusableWhenDisabled
                      >
                        {assets.isFetchingNextPage ? "Cargando…" : "Cargar más"}
                      </Button>
                    )}
                  </>
                ) : (
                  <p>
                    {hasFilters(filters)
                      ? "Ningún activo coincide con la búsqueda."
                      : "Todavía no hay activos."}
                  </p>
                )}
              </>
            ) : (
              <Pending queries={[assets]} />
            ))}
        </>
      ) : (
        <Pending queries={[assets, categories, places]} />
      )}
    </>
  );
}
