import type { AssetHistory } from "../dominio/asset-history";

/** The document could not be built. The cause is for the log only. */
export class AssetHistoryFailed extends Error {
  constructor(cause?: unknown) {
    super("The asset history could not be built", { cause });
    this.name = "AssetHistoryFailed";
  }
}

/** Draws the history on as many A4 pages as it needs. */
export interface AssetHistoryRenderer {
  render(history: AssetHistory): Promise<Buffer>;
}
