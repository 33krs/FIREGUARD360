// The sheet of an asset, read only, worded as on the web.
import {
  NO_DATA,
  formatAmount,
  formatDay,
  formatMonths,
  formatValue,
  groupLabel,
  placeEntries,
  readAsset,
  readAssetValue,
  readCategories,
  readPlaces,
  stateLabel,
  type Asset,
} from "@fireguard/shared";
import { ApiError } from "../api/client.ts";
import type { Ask } from "../session/session.ts";

export interface SheetRow {
  label: string;
  value: string;
}

export interface AssetSheet {
  name: string;
  rows: SheetRow[];
}

// The identifiers come from the address of the screen, which a link may write.
const ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** Its place, or the cart it is inside and the place of that cart. */
function where(
  asset: Asset,
  cart: Asset | null,
  places: ReadonlyMap<string, string>,
): string {
  if (asset.containerId === null)
    return places.get(asset.placeId ?? "") ?? NO_DATA;
  if (!cart) return "Dentro de un carro";
  const place = places.get(cart.placeId ?? "");
  const inside = `Dentro del carro ${cart.code} (${cart.name})`;
  return place ? `${inside} · ${place}` : inside;
}

export async function loadSheet(
  ask: Ask,
  organizationId: string | undefined,
  assetId: string | undefined,
): Promise<AssetSheet> {
  if (!ID.test(organizationId ?? "") || !ID.test(assetId ?? ""))
    throw new ApiError(404);
  const base = `/organizations/${organizationId}`;
  const [asset, categories, places] = await Promise.all([
    ask(`${base}/assets/${assetId}`, readAsset),
    ask(`${base}/categories`, readCategories),
    ask(`${base}/places`, readPlaces),
  ]);
  const retired = asset.state === "DE_BAJA";
  // Neither the cart nor the value keeps the sheet from being read.
  const cart =
    asset.containerId === null
      ? null
      : await ask(`${base}/assets/${asset.containerId}`, readAsset).catch(
          () => null,
        );
  const value = retired
    ? null
    : await ask(`${base}/assets/${assetId}/valuation`, readAssetValue).then(
        ({ currentValue }) => formatValue(currentValue),
        () => "No disponible",
      );

  const category = categories.find(({ id }) => id === asset.categoryId);
  const placeNames = new Map(
    placeEntries(places).map(({ id, path }) => [id, path]),
  );
  const rows: [string, string][] = [
    ["Código", asset.code],
    ["Estado", stateLabel(asset.state)],
    [
      "Categoría",
      category ? `${category.name} (${groupLabel(category.group)})` : NO_DATA,
    ],
    ["Lugar", where(asset, cart, placeNames)],
    ["Marca", asset.brand ?? NO_DATA],
    ["Modelo", asset.model ?? NO_DATA],
    ["Número de serie", asset.serialNumber ?? NO_DATA],
    ["Fecha de adquisición", formatDay(asset.acquisitionDate)],
    ["Costo", formatAmount(asset.cost)],
    ["Vida útil", formatMonths(asset.usefulLifeMonths)],
    ["Valor residual", formatAmount(asset.residualValue)],
    // The API works out no value for a retired asset.
    ...(value === null ? [] : [["Valor actual", value] as [string, string]]),
    ["Fecha de vencimiento", formatDay(asset.expiryDate)],
    ...(retired
      ? ([
          ["Fecha de la baja", formatDay(asset.decommissionedOn ?? null)],
          ["Motivo de la baja", asset.decommissionReason ?? NO_DATA],
        ] as [string, string][])
      : []),
  ];
  return {
    name: asset.name,
    rows: rows.map(([label, value]) => ({ label, value })),
  };
}
