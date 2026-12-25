// The sheet an export is: the columns of the import template, so that both read
// the same, and what each asset is worth today. Pure, like the rest of the domain.
import { COLUMNS, type Cell } from "./sheet";

export const EXPORT_COLUMNS = [...COLUMNS, "valor_actual_clp"] as const;

export type ExportColumn = (typeof EXPORT_COLUMNS)[number];

/** What is said where the data to work a value out is missing. */
export const NO_DATA = "Sin datos";

/** An asset as the sheet needs it; days are `YYYY-MM-DD`. */
export interface ExportedAsset {
  code: string;
  name: string;
  category: string;
  /** The names of its place, from the outermost. */
  place: readonly string[];
  brand: string | null;
  model: string | null;
  serialNumber: string | null;
  state: string;
  acquisitionDate: string | null;
  cost: number | null;
  usefulLifeMonths: number | null;
  residualValue: number;
  expiryDate: string | null;
  heldBy: string | null;
  cart: string | null;
}

/** A spreadsheet has no days before 1900: those are written as the template takes them. */
function dayCell(day: string | null): Cell {
  if (day === null) return null;
  return day < "1900-03-01"
    ? day.split("-").reverse().join("/")
    : new Date(`${day}T00:00:00.000Z`);
}

/** The cells of an asset, in the order of the columns. */
export function exportRow(asset: ExportedAsset, value: number | null): Cell[] {
  const cells: Record<ExportColumn, Cell> = {
    codigo: asset.code,
    nombre: asset.name,
    categoria: asset.category,
    ubicacion: asset.place.join(" > ") || null,
    marca: asset.brand,
    modelo: asset.model,
    numero_serie: asset.serialNumber,
    estado: asset.state,
    fecha_adquisicion: dayCell(asset.acquisitionDate),
    costo_clp: asset.cost,
    vida_util_meses: asset.usefulLifeMonths,
    valor_residual_clp: asset.residualValue,
    fecha_vencimiento: dayCell(asset.expiryDate),
    asignado_a_rut: asset.heldBy,
    contenedor_codigo: asset.cart,
    // A retired asset is worth nothing to the inventory.
    valor_actual_clp: asset.state === "DE_BAJA" ? null : (value ?? NO_DATA),
  };
  return EXPORT_COLUMNS.map((column) => cells[column]);
}
