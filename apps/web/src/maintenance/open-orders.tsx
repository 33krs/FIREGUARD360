import { useInfiniteQuery } from "@tanstack/react-query";
import { LoadMore, retrying } from "../inventory/assets/asset-paging.tsx";
import { LoadProblem } from "../inventory/load-state.tsx";
import { useOrganization } from "../organizations/organization-layout.tsx";
import { ordersQuery } from "./maintenance-store.ts";
import { OrderList } from "./order-list.tsx";

/**
 * The orders that are open, of an asset or of every one, a page at a time: what
 * has an asset in maintenance, and what can be closed.
 */
export function OpenOrders({
  assetId = "",
  empty,
}: {
  assetId?: string;
  empty: string;
}) {
  const { organization } = useOrganization();
  const orders = useInfiniteQuery(
    ordersQuery(organization.id, { status: "open", assetId }),
  );
  const rows = orders.data?.pages.flatMap((page) => page.orders);
  return (
    <>
      <LoadProblem queries={[retrying(orders)]} />
      {!rows ? (
        // Reading it failed, which the problem above says, or it is on its way.
        !orders.isError && <p role="status">Cargando…</p>
      ) : (
        <>
          <OrderList orders={rows} empty={empty} showAsset={assetId === ""} />
          <LoadMore pages={orders} />
        </>
      )}
    </>
  );
}
