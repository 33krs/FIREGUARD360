import { useIsMutating } from "@tanstack/react-query";
import { useState } from "react";
import { Button } from "#components/ui/button";
import { useOrganization } from "../../organizations/organization-layout.tsx";
import { assetEndKey } from "../inventory-store.ts";
import type { Asset } from "./asset.ts";
import { DecommissionForm } from "./decommission-form.tsx";
import { DeleteConfirmation } from "./delete-confirmation.tsx";

type End = "decommission" | "delete";

/**
 * The two ways an asset ends, for whoever manages the inventory: a baja, for
 * one that existed and is retired, and a deletion, for one registered by
 * mistake. A baja is not offered again, and neither is a deletion of it.
 */
export function AssetEnd({ asset }: { asset: Asset }) {
  const { organization, canManage } = useOrganization();
  const [open, setOpen] = useState<End>();
  // Undefined until one was closed, so that only closing moves the focus back.
  const [back, setBack] = useState<End>();
  const busy =
    useIsMutating({ mutationKey: assetEndKey(organization.id, asset.id) }) > 0;
  if (!canManage || asset.state === "DE_BAJA") return null;

  const close = (kind: End) => () => {
    setBack(kind);
    setOpen(undefined);
  };
  return (
    <section
      aria-labelledby="end-title"
      className="flex flex-col items-start gap-3"
    >
      <h2 id="end-title" className="font-medium">
        Dar de baja o eliminar
      </h2>
      {open === "decommission" ? (
        <DecommissionForm asset={asset} cancel={close("decommission")} />
      ) : open === "delete" ? (
        <DeleteConfirmation asset={asset} cancel={close("delete")} />
      ) : (
        <>
          <p className="text-sm text-muted-foreground">
            Dar de baja retira un activo que existió: se conserva en el
            historial y no se puede deshacer. Eliminar es para uno registrado
            por error: deja de aparecer en listados y reportes.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button
              autoFocus={back === "decommission"}
              variant="outline"
              className="h-10"
              disabled={busy}
              focusableWhenDisabled
              onClick={() => setOpen("decommission")}
            >
              Dar de baja
            </Button>
            <Button
              autoFocus={back === "delete"}
              variant="outline"
              className="h-10"
              disabled={busy}
              focusableWhenDisabled
              onClick={() => setOpen("delete")}
            >
              Eliminar
            </Button>
          </div>
        </>
      )}
    </section>
  );
}
