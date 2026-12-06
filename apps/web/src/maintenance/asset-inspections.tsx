import { useIsMutating } from "@tanstack/react-query";
import { useState } from "react";
import { Button } from "#components/ui/button";
import type { Asset } from "../inventory/assets/asset.ts";
import { Notice } from "../inventory/saved-notice.tsx";
import { useOrganization } from "../organizations/organization-layout.tsx";
import { InspectionForm } from "./inspection-form.tsx";
import { InspectionHistory } from "./inspection-history.tsx";
import { inspectionSaid } from "./inspection.ts";
import { inspectionKey } from "./maintenance-store.ts";

/**
 * The inspections of an asset and the way to make one, for the roles that may
 * sign them and only while the asset was not retired; the API decides again
 * when it is sent.
 */
export function AssetInspections({ asset }: { asset: Asset }) {
  const { organization, canInspect } = useOrganization();
  const offered = canInspect && asset.state !== "DE_BAJA";
  const [open, setOpen] = useState(false);
  // Undefined until the form was closed, so that only closing moves the focus.
  const [back, setBack] = useState(false);
  // What was said of the last inspection; its number says it again.
  const [said, setSaid] = useState<{ message: string; number: number }>();
  const busy =
    useIsMutating({ mutationKey: inspectionKey(organization.id, asset.id) }) >
    0;

  return (
    <section
      aria-labelledby="inspections-title"
      className="flex flex-col items-start gap-3"
    >
      <h2 id="inspections-title" className="font-medium">
        Inspecciones
      </h2>
      {said && !open && <Notice key={said.number} message={said.message} />}
      {offered && !open && (
        <Button
          autoFocus={back}
          className="h-10"
          disabled={busy}
          focusableWhenDisabled
          onClick={() => {
            setSaid(undefined);
            setOpen(true);
          }}
        >
          Inspeccionar
        </Button>
      )}
      {/* The form stays until its answer, even if the asset has changed. */}
      {open && (
        <InspectionForm
          asset={asset}
          cancel={() => {
            setBack(true);
            setOpen(false);
          }}
          recorded={(inspection) => {
            setBack(false);
            setOpen(false);
            setSaid((last) => ({
              message: inspectionSaid(inspection),
              number: (last?.number ?? 0) + 1,
            }));
          }}
        />
      )}
      <InspectionHistory assetId={asset.id} />
    </section>
  );
}
