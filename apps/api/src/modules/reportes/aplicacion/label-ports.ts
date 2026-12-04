import type { Label, LabelSize } from "../dominio/label-sheet";

/** The document could not be built. The cause is for the log only. */
export class LabelSheetFailed extends Error {
  constructor(cause?: unknown) {
    super("The label sheet could not be built", { cause });
    this.name = "LabelSheetFailed";
  }
}

/** Draws the labels, in the order given, on as many A4 pages as they need. */
export interface LabelRenderer {
  render(size: LabelSize, labels: readonly Label[]): Promise<Buffer>;
}
