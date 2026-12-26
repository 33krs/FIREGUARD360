// The sheet of an asset, worded as on the web, and what may be done with it.
import {
  NO_DATA,
  availableMovements,
  canRecordInspections,
  canRecordMovements,
  formatAmount,
  formatDay,
  formatMonths,
  formatValue,
  groupLabel,
  holderText,
  holdsOthers,
  placeEntries,
  readAsset,
  readAssetValue,
  readCategories,
  readHistory,
  readPeople,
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

/** What the person may do with the asset now. */
export interface SheetActions {
  assign: boolean;
  giveBack: boolean;
  inspect: boolean;
}

export interface AssetSheet {
  name: string;
  rows: SheetRow[];
  actions: SheetActions;
}

const ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/**
 * The identifiers come from the address of the screen, which a link may write:
 * one that names nothing is not asked about.
 */
export function assertIds(...ids: (string | undefined)[]) {
  if (!ids.every((id) => ID.test(id ?? ""))) throw new ApiError(404);
}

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
  /** The person's role in that organization; none when not a member. */
  role?: string,
): Promise<AssetSheet> {
  assertIds(organizationId, assetId);
  const base = `/organizations/${organizationId}`;
  const [asset, categories, places, history] = await Promise.all([
    ask(`${base}/assets/${assetId}`, readAsset),
    ask(`${base}/categories`, readCategories),
    ask(`${base}/places`, readPlaces),
    // Not knowing who holds it keeps the sheet readable, and offers no movement.
    ask(`${base}/assets/${assetId}/movements`, readHistory).catch(() => null),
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

  const holder = history?.holder;
  const holding = holder
    ? holderText(
        holder,
        await ask(`${base}/people`, readPeople).then(
          (people) => people.find(({ id }) => id === holder.personId)?.name,
          () => undefined,
        ),
      )
    : history
      ? "No está asignado a nadie."
      : "No disponible";

  const category = categories.find(({ id }) => id === asset.categoryId);
  const placeNames = new Map(
    placeEntries(places).map(({ id, path }) => [id, path]),
  );
  const rows: [string, string][] = [
    ["Código", asset.code],
    ["Estado", stateLabel(asset.state)],
    ["Asignación", holding],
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
  const available =
    history &&
    availableMovements({
      state: asset.state,
      isCart: holdsOthers(category),
      holder: history.holder,
    });
  const moves = role !== undefined && canRecordMovements(role);
  return {
    name: asset.name,
    rows: rows.map(([label, value]) => ({ label, value })),
    actions: {
      assign: moves && available?.assign === true,
      giveBack: moves && available?.giveBack === true,
      inspect: role !== undefined && canRecordInspections(role) && !retired,
    },
  };
}
