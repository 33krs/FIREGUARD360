import type { PersonSheet } from "../dominio/person-sheet";

/** The document could not be built. The cause is for the log only. */
export class PersonSheetFailed extends Error {
  constructor(cause?: unknown) {
    super("The person sheet could not be built", { cause });
    this.name = "PersonSheetFailed";
  }
}

/** Draws the sheet on as many A4 pages as it needs. */
export interface PersonSheetRenderer {
  render(sheet: PersonSheet): Promise<Buffer>;
}
