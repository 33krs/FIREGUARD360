import { useQueryClient } from "@tanstack/react-query";
import { RequestedDownload } from "../../components/requested-download.tsx";
import { useOrganization } from "../../organizations/organization-layout.tsx";
import { EXPORT_FILE } from "../imports/sheet.ts";
import { fetchInventory } from "../inventory-store.ts";
import { exportProblem } from "../messages.ts";
import type { AssetFilters } from "./asset-list.ts";

/**
 * Every asset of the list shown as a workbook. It belongs to those filters:
 * give it a `key` of them.
 */
export function InventoryExport({ filters }: { filters: AssetFilters }) {
  const client = useQueryClient();
  const { accountId, organization } = useOrganization();
  return (
    <RequestedDownload
      label="Exportar a Excel"
      busy="Generando…"
      name={EXPORT_FILE}
      ready="El archivo está listo, con todos los activos de esta lista."
      make={() =>
        fetchInventory(client, organization.id, { account: accountId, filters })
      }
      problem={exportProblem}
    />
  );
}
