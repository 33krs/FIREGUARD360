import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { Link, useSearchParams } from "react-router";
import { NativeSelectOption } from "#components/ui/native-select";
import { Field } from "../components/field.tsx";
import { Select } from "../components/select.tsx";
import { LoadMore, retrying } from "../inventory/assets/asset-paging.tsx";
import { assetQuery } from "../inventory/inventory-store.ts";
import { LoadProblem, Pending } from "../inventory/load-state.tsx";
import { PageHeading } from "../inventory/page.tsx";
import { useOrganization } from "../organizations/organization-layout.tsx";
import { ordersQuery } from "./maintenance-store.ts";
import { OrderList } from "./order-list.tsx";
import {
  orderFiltersAddress,
  readOrderFilters,
  STATUS_LABELS,
  type OrderStatus,
} from "./order.ts";

const STATUSES = Object.keys(STATUS_LABELS) as OrderStatus[];

/** How many orders are shown, and whether there are more. */
const summary = (shown: number, more: boolean) =>
  more
    ? `Se muestran ${shown} órdenes; hay más.`
    : `${shown} ${shown === 1 ? "orden" : "órdenes"}.`;

/**
 * Every order of the organization, newest first: open, done and cancelled. The
 * address says what is asked for, so that it can be kept and shared.
 */
export function OrdersPage() {
  const { organization, paths } = useOrganization();
  const [params, setParams] = useSearchParams();
  const filters = readOrderFilters(params);
  const orders = useInfiniteQuery(ordersQuery(organization.id, filters));
  const asset = useQuery({
    ...assetQuery(organization.id, filters.assetId),
    enabled: filters.assetId !== "",
  });
  const rows = orders.data?.pages.flatMap((page) => page.orders);
  const filtered = filters.status !== "" || filters.assetId !== "";
  return (
    <>
      <PageHeading title="Órdenes de mantención" />
      <Field name="status" label="Estado">
        {(control) => (
          <Select
            {...control}
            value={filters.status}
            onChange={(event) =>
              setParams(
                orderFiltersAddress({
                  ...filters,
                  status: event.target.value as OrderStatus | "",
                }),
              )
            }
          >
            <NativeSelectOption value="">Todos</NativeSelectOption>
            {STATUSES.map((status) => (
              <NativeSelectOption key={status} value={status}>
                {STATUS_LABELS[status]}
              </NativeSelectOption>
            ))}
          </Select>
        )}
      </Field>
      {filters.assetId !== "" && (
        <p className="flex flex-wrap items-center gap-x-2">
          <span>
            Solo las órdenes de{" "}
            {asset.data ? (
              <Link
                to={paths.asset(asset.data.id)}
                className="underline underline-offset-4"
              >
                {asset.data.code} — {asset.data.name}
              </Link>
            ) : (
              "un activo"
            )}
            .
          </span>
          <Link
            to={{
              search: orderFiltersAddress({
                ...filters,
                assetId: "",
              }).toString(),
            }}
            className="inline-flex min-h-10 items-center underline underline-offset-4"
          >
            Ver las de todos los activos
          </Link>
        </p>
      )}
      <LoadProblem queries={[retrying(orders)]} />
      {!rows ? (
        <Pending queries={[orders]} />
      ) : (
        <>
          <p role="status" className="text-sm text-muted-foreground">
            {summary(rows.length, orders.hasNextPage)}
          </p>
          <OrderList
            orders={rows}
            empty={
              filtered
                ? "No hay órdenes con esos filtros."
                : "Todavía no hay órdenes de mantención."
            }
          />
          <LoadMore pages={orders} />
        </>
      )}
    </>
  );
}
