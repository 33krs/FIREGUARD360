// The Excel file of an import: what the API takes, what it answers about one
// and why it refuses it. How a refusal is worded is in `messages`.
import { hasStrings, isRecord, listIn } from "../../api/answers.ts";
import { ApiError } from "../../api/http.ts";
import { NotSent } from "../../session/session.ts";

export const TEMPLATE_FILE = "plantilla-inventario.xlsx";
export const EXPORT_FILE = "inventario.xlsx";
export const XLSX_TYPE =
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
/** Declared on the form, so that the chooser offers workbooks. */
export const SHEET_TYPES = `.xlsx,${XLSX_TYPE}`;
export const MAX_SHEET_BYTES = 2 * 1024 * 1024;
export const MAX_SHEET_ROWS = 1_000;

/** What an import creates; a review counts the rows without errors. */
export interface ImportSummary {
  assets: number;
  assignments: number;
  inCarts: number;
}

export interface RowError {
  /** The number of the row in the sheet; the headers are row 1. */
  row: number;
  /** The header of the column at fault. */
  column: string;
  /** The API's code for why. */
  reason: string;
}

export interface SheetReview {
  summary: ImportSummary;
  errors: RowError[];
}

const isSummary = (value: unknown): value is ImportSummary =>
  isRecord(value) &&
  ["assets", "assignments", "inCarts"].every(
    (count) => typeof value[count] === "number",
  );

const isRowError = (value: unknown): value is RowError =>
  hasStrings(value, "column", "reason") &&
  isRecord(value) &&
  typeof value.row === "number";

const isString = (value: unknown): value is string => typeof value === "string";

export function readReview(body: unknown): SheetReview | undefined {
  const errors = listIn(body, "errors", isRowError);
  return errors && isRecord(body) && isSummary(body.summary)
    ? { summary: body.summary, errors }
    : undefined;
}

export const readImported = (body: unknown): ImportSummary | undefined =>
  isRecord(body) && isSummary(body.summary) ? body.summary : undefined;

/** The file cannot be taken at all, for a reason of the API's. */
export class SheetRefused extends ApiError {
  why: string;
  /** The columns it is about, when it is about columns. */
  columns: string[];

  constructor(why: string, columns: string[]) {
    super(400);
    this.name = "SheetRefused";
    this.why = why;
    this.columns = columns;
  }
}

/** Some rows cannot be imported, so none was. */
export class RowsRefused extends ApiError {
  errors: RowError[];

  constructor(errors: RowError[]) {
    super(409);
    this.name = "RowsRefused";
    this.errors = errors;
  }
}

/** The browser could not read the chosen file, so nothing was sent. */
export class SheetUnreadable extends Error {
  constructor() {
    super("The chosen file could not be read");
    this.name = "SheetUnreadable";
  }
}

/** What a refusal says about the file or its rows, when it says it. */
export function readRefusal(
  status: number,
  body: unknown,
): ApiError | undefined {
  if (status === 400 && isRecord(body) && isString(body.reason)) {
    const { columns } = body;
    return new SheetRefused(
      body.reason,
      Array.isArray(columns) ? columns.filter(isString) : [],
    );
  }
  const errors = listIn(body, "errors", isRowError);
  return status === 409 && errors?.length ? new RowsRefused(errors) : undefined;
}

/**
 * Whether the review of a file still holds after an import of it failed: only
 * when nothing was looked at and trying again is what is asked. A lost import
 * asks for another review, which also tells whether it was done.
 */
export function mayImportAgain(error: unknown): boolean {
  if (error instanceof NotSent) return true;
  return (
    error instanceof ApiError && (error.status === 429 || error.status === 503)
  );
}

const counted = (count: number, one: string, many: string) =>
  `${count} ${count === 1 ? one : many}`;

export function describeCreated({
  assets,
  assignments,
  inCarts,
}: ImportSummary): string {
  const inside = inCarts
    ? ` (${counted(inCarts, "dentro de un carro", "dentro de carros")})`
    : "";
  const assigned = assignments
    ? ` y ${counted(assignments, "asignación", "asignaciones")}`
    : "";
  return `${counted(assets, "activo", "activos")}${inside}${assigned}`;
}
