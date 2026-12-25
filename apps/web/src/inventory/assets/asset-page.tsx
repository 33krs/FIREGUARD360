import { useQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { Link, useParams } from "react-router";
import { LinkButton } from "../../components/link-button.tsx";
import { useOrganization } from "../../organizations/organization-layout.tsx";
import {
  cartCategoryIds,
  groupLabel,
  holdsOthers,
  type Category,
} from "../categories/category.ts";
import {
  assetQuery,
  categoriesQuery,
  placesQuery,
} from "../inventory-store.ts";
import { LoadProblem, Pending } from "../load-state.tsx";
import { isNotFound } from "../messages.ts";
import { BackLink, PageHeading, Unavailable } from "../page.tsx";
import { placeEntries } from "../places/place.ts";
import {
  formatAmount,
  formatDay,
  formatMonths,
  NO_DATA,
  type Asset,
} from "./asset.ts";
import { AssetContents } from "./asset-contents.tsx";
import { AssetEnd } from "./asset-end.tsx";
import { formatValue } from "../../reports/valuation.ts";
import { assetValueQuery } from "../../reports/valuation-store.ts";
import { AssetInspections } from "../../maintenance/asset-inspections.tsx";
import { AssetMaintenance } from "../../maintenance/asset-maintenance.tsx";
import { AssetHistory } from "./asset-history.tsx";
import { AssetMovements } from "./asset-movements.tsx";
import { AssetPhotos } from "./asset-photos.tsx";
import { AssetQr } from "./asset-qr.tsx";
import { AssetStateBadge } from "./asset-state-badge.tsx";

function details(
  asset: Asset,
  category: Category | undefined,
  where: ReactNode,
  value: ReactNode,
): [string, ReactNode][] {
  return [
    ["Código", asset.code],
    ["Estado", <AssetStateBadge key="state" state={asset.state} />],
    [
      "Categoría",
      category ? `${category.name} (${groupLabel(category.group)})` : NO_DATA,
    ],
    ["Lugar", where],
    ["Marca", asset.brand ?? NO_DATA],
    ["Modelo", asset.model ?? NO_DATA],
    ["Número de serie", asset.serialNumber ?? NO_DATA],
    ["Fecha de adquisición", formatDay(asset.acquisitionDate)],
    ["Costo", formatAmount(asset.cost)],
    ["Vida útil", formatMonths(asset.usefulLifeMonths)],
    ["Valor residual", formatAmount(asset.residualValue)],
    // The API works out no value for a retired asset.
    ...(asset.state === "DE_BAJA"
      ? []
      : ([["Valor actual", value]] satisfies [string, ReactNode][])),
    ["Fecha de vencimiento", formatDay(asset.expiryDate)],
    ...(asset.state === "DE_BAJA"
      ? ([
          ["Fecha de la baja", formatDay(asset.decommissionedOn ?? null)],
          [
            "Motivo de la baja",
            // A reason may take more than one line.
            <span key="reason" className="whitespace-pre-line">
              {asset.decommissionReason ?? NO_DATA}
            </span>,
          ],
        ] satisfies [string, ReactNode][])
      : []),
  ];
}

/** Its place, or the cart it is inside, which is a page of its own. */
function whereIs(
  asset: Asset,
  cart: Asset | undefined,
  places: ReadonlyMap<string, string>,
  to: (assetId: string) => string,
): ReactNode {
  if (asset.containerId === null)
    return places.get(asset.placeId ?? "") ?? NO_DATA;
  if (!cart) return "Dentro de un carro";
  const place = places.get(cart.placeId ?? "");
  return (
    <>
      Dentro del carro{" "}
      <Link to={to(cart.id)} className="underline underline-offset-4">
        {cart.code}
      </Link>{" "}
      ({cart.name}){place && ` · ${place}`}
    </>
  );
}

export function AssetPage() {
  const { assetId = "" } = useParams();
  const { organization, canManage, paths } = useOrganization();
  const asset = useQuery(assetQuery(organization.id, assetId));
  const categories = useQuery(categoriesQuery(organization.id));
  const places = useQuery(placesQuery(organization.id));
  // What it is inside of, when it is inside something.
  const containerId = asset.data?.containerId ?? "";
  const cart = useQuery({
    ...assetQuery(organization.id, containerId),
    enabled: containerId !== "",
  });
  const value = useQuery({
    ...assetValueQuery(organization.id, asset.data?.id ?? ""),
    enabled: asset.data !== undefined && asset.data.state !== "DE_BAJA",
  });
  const queries = [asset, categories, places, ...(containerId ? [cart] : [])];

  if (isNotFound(asset.error))
    return (
      <Unavailable
        title="Activo no encontrado"
        message="No se encontró el activo."
        to={paths.assets}
        back="Volver a Activos"
      />
    );
  if (!asset.data || !categories.data || !places.data)
    return (
      <>
        <PageHeading title="Activo" />
        <Pending queries={queries} />
        <BackLink to={paths.assets}>Volver a Activos</BackLink>
      </>
    );

  const { categoryId, state, id, name } = asset.data;
  const retired = state === "DE_BAJA";
  const category = categories.data.find(({ id }) => id === categoryId);
  const placeNames = new Map(
    placeEntries(places.data).map(({ id, path }) => [id, path]),
  );
  return (
    <>
      <PageHeading title={name}>
        {canManage && !retired && (
          <LinkButton to={paths.editAsset(id)}>Editar</LinkButton>
        )}
      </PageHeading>
      <LoadProblem queries={retired ? queries : [...queries, value]} />
      {retired && <p>Este activo está dado de baja y ya no se puede editar.</p>}
      <dl className="grid gap-3 sm:grid-cols-2">
        {details(
          asset.data,
          category,
          whereIs(asset.data, cart.data, placeNames, paths.asset),
          value.data
            ? formatValue(value.data.currentValue)
            : value.isError
              ? "No disponible"
              : "Cargando…",
        ).map(([term, value]) => (
          <div key={term}>
            <dt className="text-sm text-muted-foreground">{term}</dt>
            <dd className="wrap-anywhere">{value}</dd>
          </div>
        ))}
      </dl>
      {/* Of this asset only: what was asked on another does not follow. Their
          keys differ, as siblings with one key are drawn more than once. */}
      <AssetMovements
        key={`movements-${id}`}
        asset={asset.data}
        isCart={holdsOthers(category)}
        cartCategoryIds={cartCategoryIds(categories.data)}
        places={places.data}
      />
      <AssetMaintenance key={`maintenance-${id}`} asset={asset.data} />
      <AssetInspections key={`inspections-${id}`} asset={asset.data} />
      {canManage && (
        <AssetHistory
          key={`history-${id}`}
          asset={asset.data}
          category={category?.name}
          places={places.data}
          cartCategoryIds={cartCategoryIds(categories.data)}
        />
      )}
      <AssetPhotos key={id} asset={asset.data} />
      {holdsOthers(category) && !retired && (
        <AssetContents
          asset={asset.data}
          categories={
            new Map(categories.data.map(({ id, name }) => [id, name]))
          }
          places={placeNames}
        />
      )}
      <AssetQr asset={asset.data} reading={asset.isFetching} />
      <AssetEnd asset={asset.data} />
      <BackLink to={paths.assets}>Volver a Activos</BackLink>
    </>
  );
}
