// What a sheet of QR labels is asked for. The sizes and the limit are the
// API's (see the test that reads them from its source).
import type { Asset } from "./asset.ts";

/** The sides a QR can be printed with, in centimetres. */
export const LABEL_SIZES = [2, 3, 5] as const;

export type LabelSize = (typeof LABEL_SIZES)[number];

export const DEFAULT_LABEL_SIZE: LabelSize = 3;

/** The most labels one document holds. */
export const MAX_LABELS = 500;

/** Named assets, or what a place or a cart holds. */
export type LabelSelection =
  { assetIds: string[] } | { placeId: string } | { containerId: string };

/** A retired asset has no label. */
export const hasLabel = (asset: Pick<Asset, "state">) =>
  asset.state !== "DE_BAJA";

/** The assets of a list that are chosen and can have a label, in its order. */
export const chosenOf = <Row extends Pick<Asset, "id" | "state">>(
  assets: Row[],
  ids: ReadonlySet<string>,
): Row[] => assets.filter((asset) => ids.has(asset.id) && hasLabel(asset));
