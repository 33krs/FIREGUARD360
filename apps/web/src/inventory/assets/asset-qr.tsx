import { useMutation, useQueryClient } from "@tanstack/react-query";
import { QRCodeSVG } from "qrcode.react";
import { useRef, useState } from "react";
import { Button } from "#components/ui/button";
import { Problem } from "../../components/problem.tsx";
import { useOrganization } from "../../organizations/organization-layout.tsx";
import { inventoryKey, regenerateQr } from "../inventory-store.ts";
import { qrProblem } from "../messages.ts";
import { Notice } from "../saved-notice.tsx";
import type { Asset } from "./asset.ts";

/**
 * The QR code on an asset's label, for every role to see, and the way to
 * replace it.
 */
export function AssetQr({
  asset,
  reading,
}: {
  asset: Asset;
  /** Whether the asset is being read again. */
  reading: boolean;
}) {
  const client = useQueryClient();
  const { accountId, organization, canManage } = useOrganization();
  // Undefined until asked once, so that only cancelling moves the focus back.
  const [confirming, setConfirming] = useState<boolean>();
  // Set at once, unlike the state of the mutation: a double click sends once.
  const sending = useRef(false);
  const regenerate = useMutation({
    mutationFn: () =>
      regenerateQr(client, organization.id, {
        account: accountId,
        assetId: asset.id,
      }),
    // Whatever happened, what the server holds now is what is shown.
    onSettled: () =>
      client.invalidateQueries({ queryKey: inventoryKey(organization.id) }),
  });

  function send() {
    if (sending.current) return;
    sending.current = true;
    regenerate.mutate(undefined, {
      onSettled: (_, error) => {
        sending.current = false;
        // A failure gives the focus back to the button; a success takes it to
        // its notice.
        setConfirming(error ? false : undefined);
      },
    });
  }

  return (
    <section
      aria-labelledby="qr-title"
      className="flex flex-col items-start gap-3"
    >
      <h2 id="qr-title" className="font-medium">
        Código QR
      </h2>
      {asset.qrToken ? (
        // Black on white with its four modules of margin, whatever surrounds
        // it: what a reader needs. The origin is the application's public
        // address, the only one the API accepts a sign-in from.
        <QRCodeSVG
          value={`${window.location.origin}/q/${asset.qrToken}`}
          title={`Código QR del activo ${asset.code}`}
          size={200}
          level="Q"
          marginSize={4}
        />
      ) : (
        <p>
          {reading || regenerate.isPending
            ? "Leyendo el código vigente…"
            : "El código vigente todavía no se ha podido leer."}
        </p>
      )}
      {regenerate.isSuccess && (
        <Notice message="Se generó un código nuevo. La etiqueta anterior dejó de funcionar." />
      )}
      {regenerate.error && <Problem message={qrProblem(regenerate.error)} />}
      {canManage &&
        asset.state !== "DE_BAJA" &&
        (confirming ? (
          <div
            role="group"
            aria-labelledby="qr-warning"
            className="flex flex-col gap-2"
          >
            <p id="qr-warning" className="text-sm">
              La etiqueta actual dejará de funcionar de inmediato y habrá que
              reemplazarla. ¿Generar un código nuevo?
            </p>
            <div className="flex flex-wrap gap-2">
              {/* Stays focusable while sending, to keep the keyboard's place. */}
              <Button
                className="h-10"
                onClick={send}
                disabled={regenerate.isPending}
                focusableWhenDisabled
              >
                {regenerate.isPending ? "Generando…" : "Sí, generar"}
              </Button>
              {/* The safe answer has the focus. */}
              <Button
                autoFocus
                variant="outline"
                className="h-10"
                onClick={() => setConfirming(false)}
                disabled={regenerate.isPending}
              >
                Cancelar
              </Button>
            </div>
          </div>
        ) : (
          <Button
            autoFocus={confirming === false}
            variant="outline"
            className="h-10"
            onClick={() => {
              regenerate.reset();
              setConfirming(true);
            }}
          >
            Generar un código nuevo
          </Button>
        ))}
    </section>
  );
}
