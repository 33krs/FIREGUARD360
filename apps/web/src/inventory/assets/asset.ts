// An asset as the web shows it. What the app shows too is in the shared package.
import { NO_DATA, type Asset, type Container } from "@fireguard/shared";

export {
  ASSET_STATES,
  NO_DATA,
  formatAmount,
  formatDay,
  formatMonths,
  isAsset,
  isContainer,
  readAsset,
  stateLabel,
} from "@fireguard/shared";
export type { Asset, Container };

/** The states a person may choose; a baja has its own way. */
export const EDITABLE_STATES = ["OPERATIVO", "EN_MANTENCION"] as const;

export const ASSET_HISTORY_FILE = "historial-del-activo.pdf";

/**
 * Where an asset is, in a line: its place, or the cart it is inside and the
 * place of that cart. What is not known is not made up.
 */
export function locationOf(
  { placeId, containerId }: Pick<Asset, "placeId" | "containerId">,
  /** Where each place is, by identifier. */
  places: ReadonlyMap<string, string>,
  /** The carts known, by identifier. */
  containers: ReadonlyMap<string, Container>,
): string {
  if (containerId === null) return places.get(placeId ?? "") ?? NO_DATA;
  const cart = containers.get(containerId);
  if (!cart) return "Dentro de un carro";
  const place = places.get(cart.placeId ?? "");
  return place ? `Carro ${cart.code} · ${place}` : `Carro ${cart.code}`;
}
