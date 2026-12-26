import type { Asset, Container } from "./asset.ts";

export interface AssetPage {
  assets: Asset[];
  /** The carts that hold some of them, to say where those are. */
  containers: Container[];
  /** Where the following page starts; null when this was the last. */
  nextCursor: string | null;
}
