// The inventory as a spreadsheet. Making one changes nothing, so it is not audited.
import type { PrismaClient } from "../../../generated/prisma/client";
import { systemClock, type Clock } from "../../../common/clock";
import { listAssetsToExport } from "../../inventario";
import { calendarDayIn } from "../../mantenciones";
import { currentValue } from "../../reportes";
import { EXPORT_COLUMNS, exportRow } from "../dominio/export-sheet";
import type { Workbooks } from "./ports";

/**
 * The assets the list has for the same query, every page of them. The caller
 * must authorize first.
 */
export async function exportAssets(
  db: PrismaClient,
  workbooks: Pick<Workbooks, "write">,
  organizationId: string,
  query: Readonly<Record<string, unknown>>,
  clock: Clock = systemClock,
): Promise<Buffer> {
  const assets = await listAssetsToExport(db, organizationId, query);
  const today = calendarDayIn(clock());
  return workbooks.write([
    [...EXPORT_COLUMNS],
    ...assets.map((asset) => exportRow(asset, currentValue(asset, today))),
  ]);
}
