// What the import needs of spreadsheet files.
import type { SheetRow } from "../dominio/sheet";

export interface Workbooks {
  /**
   * The rows of the first sheet. Throws `FileRefused` when the file cannot be
   * taken. It must not hold the thread that answers requests, however the file
   * was made.
   */
  read(file: Buffer): Promise<SheetRow[]>;
  /** The empty template: the headers and nothing else. */
  template(): Promise<Buffer>;
}
