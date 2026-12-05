// How the cells of one row are read into what a creation receives, and what is
// wrong with them before anything is looked up. Whether a value can be stored
// is for the rules of a creation (inventario), not for here. Pure.
import { canonicalRut } from "../../../common/chilean-rut";
import { displayName, displayNameKey } from "../../../common/display-name";
import {
  COLUMNS,
  isBlank,
  NO_VALUE,
  type Cell,
  type Column,
  type SheetRow,
} from "./sheet";

/** Why a row is refused: stable codes, which the web words. */
export type RowReason =
  | "required"
  | "invalid"
  | "code_taken"
  | "code_repeated"
  | "unknown_category"
  | "unknown_place"
  | "unknown_cart"
  | "not_a_cart"
  | "cannot_be_inside"
  | "two_locations"
  | "unknown_person"
  | "inactive_person"
  | "cannot_be_assigned"
  | "decommissioned";

export interface RowError {
  /** The number of the row in the sheet; the headers are row 1. */
  row: number;
  column: Column;
  reason: RowReason;
}

/** The fields of a creation that a column of its own gives. */
export const FIELD_COLUMNS = {
  code: "codigo",
  name: "nombre",
  state: "estado",
  brand: "marca",
  model: "modelo",
  serialNumber: "numero_serie",
  acquisitionDate: "fecha_adquisicion",
  cost: "costo_clp",
  usefulLifeMonths: "vida_util_meses",
  residualValue: "valor_residual_clp",
  expiryDate: "fecha_vencimiento",
} as const satisfies Record<string, Column>;

export type AssetField = keyof typeof FIELD_COLUMNS;

/**
 * The longest text a cell is read with: far more than any column can hold. It
 * bounds what a hostile file can make the rows weigh.
 */
export const MAX_CELL_TEXT = 2_000;

/** The value of a cell, or undefined when it cannot be one. */
type Reader<Value> = (cell: Cell) => Value | undefined;

/**
 * Text, or a whole number as it is written: a spreadsheet makes `1001` one. A
 * text with a NUL is none, whether it was typed or marks a cell without value.
 */
const text: Reader<string> = (cell) => {
  if (typeof cell === "number")
    return Number.isSafeInteger(cell) ? String(cell) : undefined;
  return typeof cell === "string" &&
    cell.length <= MAX_CELL_TEXT &&
    !cell.includes(NO_VALUE)
    ? cell.trim()
    : undefined;
};

/** A number cell, or digits without separators. */
const wholeNumber: Reader<number> = (cell) => {
  const number =
    typeof cell === "string" && /^\d+$/.test(cell.trim())
      ? Number(cell.trim())
      : cell;
  return typeof number === "number" && Number.isSafeInteger(number)
    ? number
    : undefined;
};

/** `DD/MM/AAAA` text or a date cell, as `YYYY-MM-DD`. */
const day: Reader<string> = (cell) => {
  if (typeof cell === "string") {
    const match = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(cell.trim());
    return match ? `${match[3]}-${match[2]}-${match[1]}` : undefined;
  }
  // What is neither text, a number nor a boolean is a date.
  if (typeof cell !== "object" || !cell || Number.isNaN(cell.getTime()))
    return undefined;
  const written = cell.toISOString();
  return /^\d{4}-/.test(written) ? written.slice(0, 10) : undefined;
};

const READERS: Record<AssetField, Reader<string | number>> = {
  code: text,
  name: text,
  state: text,
  brand: text,
  model: text,
  serialNumber: text,
  acquisitionDate: day,
  cost: wholeNumber,
  usefulLifeMonths: wholeNumber,
  residualValue: wholeNumber,
  expiryDate: day,
};

/** The name key of a category or of one place, or undefined. */
function nameKey(written: string): string | undefined {
  const name = displayName(written);
  return name === null ? undefined : displayNameKey(name);
}

/** A place is named by its whole path from a root: `Cuartel > Sala`. */
function placePath(written: string): string[] | undefined {
  const keys = written.split(">").map(nameKey);
  return keys.every((key) => key !== undefined) ? keys : undefined;
}

/** One row as read: what it asks for, and what is already wrong with it. */
export interface ReadRow {
  row: number;
  errors: RowError[];
  /** What a creation receives of the row's own columns. */
  fields: Partial<Record<AssetField, string | number>>;
  /** The name key of the category named. */
  category: string | null;
  /** The name keys of the path of the place named, from a root. */
  place: string[] | null;
  /** The code of the cart named, as written. */
  cart: string | null;
  /** The RUT named, as stored. */
  rut: string | null;
  /** Whether the row names a cart, whatever it holds. */
  inCart: boolean;
  /** Whether the row names a person, whatever it holds. */
  assigned: boolean;
}

export function readRow({ row, cells }: SheetRow): ReadRow {
  const errors: RowError[] = [];
  const refuse = (column: Column, reason: RowReason) =>
    errors.push({ row, column, reason });

  /** The value of a column, or null when it is blank or cannot be read. */
  function value<Value>(column: Column, read: Reader<Value>): Value | null {
    const cell = cells[column];
    if (isBlank(cell)) return null;
    const result = read(cell as Cell);
    if (result === undefined) refuse(column, "invalid");
    return result ?? null;
  }
  const required = (column: Column) => {
    if (isBlank(cells[column])) refuse(column, "required");
  };

  const fields: ReadRow["fields"] = {};
  for (const [field, column] of Object.entries(FIELD_COLUMNS)) {
    const read = value(column, READERS[field as AssetField]);
    if (read !== null) fields[field as AssetField] = read;
  }
  for (const column of ["codigo", "nombre", "categoria", "estado"] as const)
    required(column);
  // A baja is not imported: it comes with a day and a reason of its own.
  if (fields.state === "DE_BAJA") refuse("estado", "decommissioned");

  const category = value("categoria", (cell) => {
    const written = text(cell);
    return written === undefined ? undefined : nameKey(written);
  });
  const place = value("ubicacion", (cell) => {
    const written = text(cell);
    return written === undefined ? undefined : placePath(written);
  });
  const cart = value("contenedor_codigo", text);
  const rut = value(
    "asignado_a_rut",
    (cell) => canonicalRut(cell) ?? undefined,
  );

  const inCart = !isBlank(cells.contenedor_codigo);
  // In a place or inside a cart, never both and never neither.
  if (isBlank(cells.ubicacion)) {
    if (!inCart) refuse("ubicacion", "required");
  } else if (inCart) refuse("contenedor_codigo", "two_locations");

  return {
    row,
    errors,
    fields,
    category,
    place,
    cart,
    rut,
    inCart,
    assigned: !isBlank(cells.asignado_a_rut),
  };
}

/**
 * By row, then by the column order of the template; two of one cell keep the
 * order they were found in.
 */
export function orderErrors(errors: readonly RowError[]): RowError[] {
  return [...errors].sort(
    (first, second) =>
      first.row - second.row ||
      COLUMNS.indexOf(first.column) - COLUMNS.indexOf(second.column),
  );
}
