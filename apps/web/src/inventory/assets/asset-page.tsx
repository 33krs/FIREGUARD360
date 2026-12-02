import { useQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { useParams } from "react-router";
import { LinkButton } from "../../components/link-button.tsx";
import { useOrganization } from "../../organizations/organization-layout.tsx";
import { groupLabel, type Category } from "../categories/category.ts";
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
import { AssetEnd } from "./asset-end.tsx";
import { AssetQr } from "./asset-qr.tsx";
import { AssetStateBadge } from "./asset-state-badge.tsx";

function details(
  asset: Asset,
  category: Category | undefined,
  place: string | undefined,
): [string, ReactNode][] {
  return [
    ["Código", asset.code],
    ["Estado", <AssetStateBadge key="state" state={asset.state} />],
    [
      "Categoría",
      category ? `${category.name} (${groupLabel(category.group)})` : NO_DATA,
    ],
    ["Lugar", place ?? NO_DATA],
    ["Marca", asset.brand ?? NO_DATA],
    ["Modelo", asset.model ?? NO_DATA],
    ["Número de serie", asset.serialNumber ?? NO_DATA],
    ["Fecha de adquisición", formatDay(asset.acquisitionDate)],
    ["Costo", formatAmount(asset.cost)],
    ["Vida útil", formatMonths(asset.usefulLifeMonths)],
    ["Valor residual", formatAmount(asset.residualValue)],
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

export function AssetPage() {
  const { assetId = "" } = useParams();
  const { organization, canManage, paths } = useOrganization();
  const asset = useQuery(assetQuery(organization.id, assetId));
  const categories = useQuery(categoriesQuery(organization.id));
  const places = useQuery(placesQuery(organization.id));
  const queries = [asset, categories, places];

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

  const { categoryId, placeId, state, id, name } = asset.data;
  const retired = state === "DE_BAJA";
  return (
    <>
      <PageHeading title={name}>
        {canManage && !retired && (
          <LinkButton to={paths.editAsset(id)}>Editar</LinkButton>
        )}
      </PageHeading>
      <LoadProblem queries={queries} />
      {retired && <p>Este activo está dado de baja y ya no se puede editar.</p>}
      <dl className="grid gap-3 sm:grid-cols-2">
        {details(
          asset.data,
          categories.data.find((category) => category.id === categoryId),
          placeEntries(places.data).find((entry) => entry.id === placeId)?.path,
        ).map(([term, value]) => (
          <div key={term}>
            <dt className="text-sm text-muted-foreground">{term}</dt>
            <dd className="wrap-anywhere">{value}</dd>
          </div>
        ))}
      </dl>
      <AssetQr asset={asset.data} reading={asset.isFetching} />
      <AssetEnd asset={asset.data} />
      <BackLink to={paths.assets}>Volver a Activos</BackLink>
    </>
  );
}
