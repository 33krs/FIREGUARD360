import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useRef } from "react";
import { Button } from "#components/ui/button";
import { FileDownload } from "../../components/file-download.tsx";
import { Problem } from "../../components/problem.tsx";
import { useOrganization } from "../../organizations/organization-layout.tsx";
import { EXPORT_FILE } from "../imports/sheet.ts";
import { fetchInventory } from "../inventory-store.ts";
import { exportProblem } from "../messages.ts";
import type { AssetFilters } from "./asset-list.ts";

/**
 * Every asset of the list shown as a workbook, offered to be saved once made.
 * It belongs to those filters: give it a `key` of them.
 */
export function InventoryExport({ filters }: { filters: AssetFilters }) {
  const client = useQueryClient();
  const { accountId, organization } = useOrganization();
  const root = useRef<HTMLDivElement>(null);
  // Set at once, unlike the state of the mutation: a double click asks once.
  const sending = useRef(false);
  const file = useMutation({
    // The file is not kept once the screen is left.
    gcTime: 0,
    mutationFn: () =>
      fetchInventory(client, organization.id, { account: accountId, filters }),
    onSettled: () => {
      sending.current = false;
    },
  });

  function ask() {
    if (sending.current) return;
    sending.current = true;
    file.mutate();
  }

  return (
    <div ref={root} className="flex flex-col items-start gap-3">
      {/* Stays focusable while waiting, to keep the keyboard's place. */}
      <Button
        variant="outline"
        className="h-10"
        onClick={ask}
        disabled={file.isPending}
        focusableWhenDisabled
      >
        {file.isPending ? "Generando…" : "Exportar a Excel"}
      </Button>
      {file.data && (
        <FileDownload
          file={file.data}
          name={EXPORT_FILE}
          ready="El archivo está listo, con todos los activos de esta lista."
          asker={root}
        />
      )}
      {file.error && <Problem message={exportProblem(file.error)} />}
    </div>
  );
}
