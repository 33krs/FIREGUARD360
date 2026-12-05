// The sheet of an import as a whole: the columns of the template, what makes a
// file impossible to take, and which rows it has. Pure, like the rest of the
// domain.

/** The columns of the template, in its order, which also orders the errors. */
export const COLUMNS = [
  "codigo",
  "nombre",
  "categoria",
  "ubicacion",
  "marca",
  "modelo",
  "numero_serie",
  "estado",
  "fecha_adquisicion",
  "costo_clp",
  "vida_util_meses",
  "valor_residual_clp",
  "fecha_vencimiento",
  "asignado_a_rut",
  "contenedor_codigo",
] as const;

export type Column = (typeof COLUMNS)[number];

/** The columns a file must have; the others may be absent. */
const REQUIRED_COLUMNS: readonly Column[] = [
  "codigo",
  "nombre",
  "categoria",
  "estado",
];

export const MAX_FILE_BYTES = 2 * 1024 * 1024;
export const MAX_ROWS = 1_000;

/** How many header names a refusal lists, and how much of each. */
const MAX_LISTED = 20;
const MAX_LISTED_LENGTH = 100;

/**
 * What a cell holds when it has no value to read: its formula failed or was
 * stored without a result. It is not blank, and no column takes a NUL, which
 * the database refuses, so each answers it as invalid.
 */
export const NO_VALUE = "\u0000";

/** What a cell holds; an empty one is null. A formula holds its stored result. */
export type Cell = string | number | boolean | Date | null;

/** A row that is not blank, with the number it has in the sheet. */
export interface SheetRow {
  row: number;
  cells: Partial<Record<Column, Cell>>;
}

export type FileReason =
  | "unreadable"
  | "missing_columns"
  | "unknown_columns"
  | "repeated_columns"
  | "empty"
  | "too_many_rows"
  | "expands_too_much";

/** The file cannot be taken at all, so none of its rows is looked at. */
export class FileRefused extends Error {
  constructor(
    readonly reason: FileReason,
    /** The columns it is about, when it is about columns. */
    readonly columns?: string[],
  ) {
    super("The file cannot be imported");
  }
}

export const isBlank = (cell: Cell | undefined): boolean =>
  cell === null ||
  cell === undefined ||
  (typeof cell === "string" && cell.trim() === "");

/** The letters a spreadsheet names a column by, from 0 for `A`. */
function letters(index: number): string {
  const last = String.fromCharCode(65 + (index % 26));
  return index < 26 ? last : letters(Math.floor(index / 26) - 1) + last;
}

const listed = (names: Iterable<string>) =>
  [...names]
    .slice(0, MAX_LISTED)
    .map((name) => name.slice(0, MAX_LISTED_LENGTH));

/**
 * The column each position of the sheet holds, from its first row: names are
 * matched ignoring case and the spaces around them, in any order.
 */
function readHeaders(matrix: readonly (readonly Cell[])[]): (Column | null)[] {
  const headers = matrix[0] ?? [];
  const widest = matrix.reduce(
    (most, cells) => Math.max(most, cells.length),
    0,
  );
  const used = new Set<number>();
  for (const cells of matrix.slice(1))
    cells.forEach((cell, index) => {
      if (!isBlank(cell)) used.add(index);
    });
  const found = new Set<Column>();
  const unknown: string[] = [];
  const repeated = new Set<Column>();
  const columns = Array.from({ length: widest }, (_, index) => {
    const header = headers[index];
    if (isBlank(header)) {
      // Values under no header would be left out without a word.
      if (used.has(index)) unknown.push(letters(index));
      return null;
    }
    const written = String(header).trim();
    // There is no name to repeat, so the column is named by where it is.
    if (written.includes(NO_VALUE)) {
      unknown.push(letters(index));
      return null;
    }
    const name = written.normalize("NFC").toLowerCase() as Column;
    if (!COLUMNS.includes(name)) {
      unknown.push(written);
      return null;
    }
    if (found.has(name)) repeated.add(name);
    found.add(name);
    return name;
  });
  const missing = REQUIRED_COLUMNS.filter((column) => !found.has(column));
  if (missing.length > 0) throw new FileRefused("missing_columns", missing);
  if (unknown.length > 0)
    throw new FileRefused("unknown_columns", listed(unknown));
  if (repeated.size > 0)
    throw new FileRefused("repeated_columns", listed(repeated));
  return columns;
}

/**
 * The rows to import, from the cells of the first sheet: row 1 has the headers
 * and blank rows are skipped, keeping the numbers of the others.
 */
export function readSheetRows(
  matrix: readonly (readonly Cell[])[],
): SheetRow[] {
  if (matrix.every((cells) => cells.every(isBlank)))
    throw new FileRefused("empty");
  const columns = readHeaders(matrix);
  const rows: SheetRow[] = [];
  for (let index = 1; index < matrix.length; index += 1) {
    const cells = matrix[index];
    if (cells.every(isBlank)) continue;
    if (rows.length === MAX_ROWS) throw new FileRefused("too_many_rows");
    const named: SheetRow["cells"] = {};
    cells.forEach((cell, at) => {
      const column = columns[at];
      if (column) named[column] = cell;
    });
    rows.push({ row: index + 1, cells: named });
  }
  if (rows.length === 0) throw new FileRefused("empty");
  return rows;
}
