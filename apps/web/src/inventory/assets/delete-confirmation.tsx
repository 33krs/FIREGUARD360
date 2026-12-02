import {
  useIsMutating,
  useMutation,
  useQueryClient,
} from "@tanstack/react-query";
import { useRef } from "react";
import { useNavigate } from "react-router";
import { Button } from "#components/ui/button";
import { Problem } from "../../components/problem.tsx";
import { useOrganization } from "../../organizations/organization-layout.tsx";
import { assetEndKey, deleteAsset, inventoryKey } from "../inventory-store.ts";
import { deleteProblem } from "../messages.ts";
import type { Asset } from "./asset.ts";

/** The question before an asset registered by mistake is deleted. */
export function DeleteConfirmation({
  asset,
  cancel,
}: {
  asset: Asset;
  cancel: () => void;
}) {
  const client = useQueryClient();
  const navigate = useNavigate();
  const { accountId, organization, paths } = useOrganization();
  // Set at once, unlike the state of the mutation: a double click sends once.
  const sending = useRef(false);
  const key = assetEndKey(organization.id, asset.id);
  const remove = useMutation({
    mutationKey: [...key, "delete"],
    mutationFn: () =>
      deleteAsset(client, organization.id, {
        account: accountId,
        assetId: asset.id,
      }),
    // Whatever happened, what the server holds now is what is shown.
    onSettled: () => {
      void client.invalidateQueries({
        queryKey: inventoryKey(organization.id),
      });
    },
  });
  // Asked of every request, not only this screen's: one sent before the asset
  // was left and opened again is still under way.
  const busy = useIsMutating({ mutationKey: key }) > 0;

  function send() {
    if (sending.current || busy) return;
    sending.current = true;
    remove.mutate(undefined, {
      // Neither runs once the screen is gone, so a late answer leads nowhere.
      onSuccess: () =>
        navigate(paths.assets, {
          replace: true,
          state: { notice: `Se eliminó el activo ${asset.code}.` },
        }),
      onError: () => {
        sending.current = false;
      },
    });
  }

  return (
    <div
      role="group"
      aria-labelledby="delete-warning"
      className="flex flex-col gap-2"
    >
      <p id="delete-warning" className="text-sm">
        ¿Eliminar el activo {asset.code}? Dejará de aparecer en listados y
        reportes, y su código podrá volver a usarse. Hágalo solo si se registró
        por error; si el activo existió y se retira, dé de baja.
      </p>
      {remove.error && <Problem message={deleteProblem(remove.error)} />}
      <div className="flex flex-wrap gap-2">
        {/* Stays focusable while sending, to keep the keyboard's place. */}
        <Button
          variant="destructive"
          className="h-10"
          onClick={send}
          disabled={busy}
          focusableWhenDisabled
        >
          {busy ? "Eliminando…" : "Sí, eliminar"}
        </Button>
        {/* The safe answer has the focus. */}
        <Button
          autoFocus
          variant="outline"
          className="h-10"
          onClick={cancel}
          disabled={busy}
        >
          Cancelar
        </Button>
      </div>
    </div>
  );
}
