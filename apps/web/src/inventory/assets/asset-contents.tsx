import { useInfiniteQuery } from "@tanstack/react-query";
import { useOrganization } from "../../organizations/organization-layout.tsx";
import { assetListQuery } from "../inventory-store.ts";
import { LoadProblem, Pending } from "../load-state.tsx";
import type { Asset } from "./asset.ts";
import { NO_FILTERS } from "./asset-list.ts";
import { LoadMore, retrying, summary } from "./asset-paging.tsx";
import { AssetTable } from "./asset-table.tsx";

/**
 * What is inside an asset that holds others, a cart: the assets whose cart it
 * is, a page at a time, each saying the cart and its place as the list does.
 */
export function AssetContents({
  asset,
  categories,
  places,
}: {
  asset: Asset;
  /** Names by identifier. */
  categories: Map<string, string>;
  /** Where each place is, by identifier. */
  places: Map<string, string>;
}) {
  const { organization, paths } = useOrganization();
  const contents = useInfiniteQuery(
    assetListQuery(organization.id, { ...NO_FILTERS, containerId: asset.id }),
  );
  const rows = contents.data?.pages.flatMap((page) => page.assets);
  const containers = new Map(
    (contents.data?.pages ?? [])
      .flatMap((page) => page.containers)
      .map((container) => [container.id, container]),
  );
  return (
    <section
      aria-labelledby="contents-title"
      className="flex flex-col items-start gap-3"
    >
      <h2 id="contents-title" className="font-medium">
        Contenido
      </h2>
      <LoadProblem queries={[retrying(contents)]} />
      {!rows ? (
        <Pending queries={[contents]} />
      ) : rows.length ? (
        <>
          <p role="status" className="text-sm text-muted-foreground">
            {summary(rows.length, contents.hasNextPage)}
          </p>
          <div className="w-full">
            <AssetTable
              assets={rows}
              categories={categories}
              places={places}
              containers={containers}
              to={paths.asset}
            />
          </div>
          <LoadMore pages={contents} />
        </>
      ) : (
        <p>Todavía no hay activos dentro.</p>
      )}
    </section>
  );
}
