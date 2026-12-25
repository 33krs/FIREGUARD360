import {
  useInfiniteQuery,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { RequestedDownload } from "../../components/requested-download.tsx";
import {
  inspectionsQuery,
  ordersQuery,
} from "../../maintenance/maintenance-store.ts";
import { useOrganization } from "../../organizations/organization-layout.tsx";
import {
  cartsQuery,
  fetchAssetHistory,
  movementsQuery,
  peopleQuery,
} from "../inventory-store.ts";
import { assetHistoryProblem } from "../messages.ts";
import type { Place } from "../places/place.ts";
import { ASSET_HISTORY_FILE, type Asset } from "./asset.ts";

/** Everything recorded of the asset, as a PDF, retired or not. */
export function AssetHistory({
  asset,
  category,
  places,
  cartCategoryIds,
}: {
  asset: Asset;
  category: string | undefined;
  places: Place[];
  cartCategoryIds: string[];
}) {
  const client = useQueryClient();
  const { accountId, organization } = useOrganization();
  // What the document tells: read here to know when a made one is out of date.
  const movements = useQuery(movementsQuery(organization.id, asset.id));
  const people = useQuery(peopleQuery(organization.id));
  const carts = useQuery(cartsQuery(organization.id, cartCategoryIds));
  const orders = useInfiniteQuery(
    ordersQuery(organization.id, { status: "", assetId: asset.id }),
  );
  const inspections = useInfiniteQuery(
    inspectionsQuery(organization.id, asset.id),
  );
  const told = [movements, people, carts, orders, inspections];
  // The button comes once they are read, so that reading them does not take
  // away what was asked for meanwhile.
  if (told.some(({ isPending }) => isPending)) return null;
  // Of the people, only who the movements name is told.
  const named = new Set(
    movements.data?.movements.map(({ personId }) => personId),
  );
  return (
    <RequestedDownload
      // A file made before anything it tells changed is not offered.
      key={JSON.stringify([
        asset,
        category,
        places,
        movements.data,
        carts.data,
        people.data?.filter(({ id }) => named.has(id)),
        // The newest of each: reading further back changes nothing it tells.
        orders.data?.pages[0],
        inspections.data?.pages[0],
      ])}
      label="Historial completo (PDF)"
      busy="Generando…"
      name={ASSET_HISTORY_FILE}
      ready="El historial está listo."
      make={() =>
        fetchAssetHistory(client, organization.id, {
          account: accountId,
          assetId: asset.id,
        })
      }
      problem={assetHistoryProblem}
    />
  );
}
