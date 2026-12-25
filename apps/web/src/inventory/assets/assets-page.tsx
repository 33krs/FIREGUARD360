import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { useSearchParams } from "react-router";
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
  filterProblems,
  readFilters,
  type AssetFilters,
} from "./asset-list.ts";
import { LoadMore, retrying, summary } from "./asset-paging.tsx";
import { AssetTable } from "./asset-table.tsx";
import { InventoryExport } from "./inventory-export.tsx";
import { LabelSelectionPanel } from "./label-selection.tsx";
import { chosenOf, hasLabel } from "./labels.ts";

/** The home of an organization. */
export function AssetsPage() {
  const { organization, canManage, paths } = useOrganization();
  const [params, setParams] = useSearchParams();
  const filters = readFilters(params);
  // What the API would refuse is said, and not asked.
  const problems = filterProblems(filters);
  const refused = Object.keys(problems).length > 0;
  const assets = useInfiniteQuery({
    ...assetListQuery(organization.id, filters),
    enabled: !refused,
  });
  const categories = useQuery(categoriesQuery(organization.id));
  const places = useQuery(placesQuery(organization.id));

  // What is marked belongs to the list shown: another search starts again, so
  // that nothing unseen is printed.
  const shown = addressOf(filters).toString();
  const [marked, setMarked] = useState<ReadonlySet<string>>(new Set<string>());
  const [markedIn, setMarkedIn] = useState(shown);
  if (markedIn !== shown) {
    setMarkedIn(shown);
    setMarked(new Set());
  }

  function mark(assetIds: string[], on: boolean) {
    setMarked((before) => {
      const after = new Set(before);
      for (const id of assetIds)
        if (on) after.add(id);
        else after.delete(id);
      return after;
    });
  }

  function search(next: AssetFilters) {
    const address = addressOf(next).toString();
    // The same search again reads the list again.
    if (address === shown) void assets.refetch();
    else setParams(address);
  }

  const rows = assets.data?.pages.flatMap((page) => page.assets);
  // Nothing is offered to be chosen where nothing shown can have a label.
  const choosing = canManage && !!rows?.some(hasLabel);
  // Each page names the carts of its own assets.
  const containers = new Map(
    (assets.data?.pages ?? [])
      .flatMap((page) => page.containers)
      .map((container) => [container.id, container]),
  );
  return (
    <>
      <PageHeading title="Activos">
        {canManage && (
          <div className="flex flex-wrap gap-2">
            <LinkButton to={paths.importAssets} variant="outline">
              Importar desde Excel
            </LinkButton>
            <LinkButton to={paths.newAsset}>Nuevo activo</LinkButton>
          </div>
        )}
      </PageHeading>
      {categories.data && places.data ? (
        <>
          <AssetFilterForm
            filters={filters}
            problems={problems}
            categories={categories.data}
            places={places.data}
            clear={paths.assets}
            onSearch={search}
          />
          <LoadProblem queries={[categories, places]} />
          {!refused &&
            (rows ? (
              <>
                <LoadProblem queries={[retrying(assets)]} />
                {rows.length ? (
                  <>
                    <p role="status" className="text-sm text-muted-foreground">
                      {summary(rows.length, assets.hasNextPage)}
                    </p>
                    {canManage && (
                      <InventoryExport key={shown} filters={filters} />
                    )}
                    {choosing && (
                      <LabelSelectionPanel
                        assetIds={chosenOf(rows, marked).map(({ id }) => id)}
                        onClear={() => setMarked(new Set())}
                      />
                    )}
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
                      containers={containers}
                      to={paths.asset}
                      choice={choosing ? { chosen: marked, mark } : undefined}
                    />
                    <LoadMore pages={assets} />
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
