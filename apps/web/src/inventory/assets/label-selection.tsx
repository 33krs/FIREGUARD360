import { useEffect, useRef } from "react";
import { Button } from "#components/ui/button";
import { tooManyLabels } from "../messages.ts";
import { LabelPrinter } from "./label-printer.tsx";

/** What can be done with the assets chosen in the list. */
export function LabelSelectionPanel({
  assetIds,
  onClear,
}: {
  assetIds: string[];
  onClear: () => void;
}) {
  const count = assetIds.length;
  const hint = useRef<HTMLParagraphElement>(null);
  // Set by the button that clears, which goes away with what it cleared.
  const cleared = useRef(false);
  useEffect(() => {
    if (count > 0 || !cleared.current) return;
    cleared.current = false;
    hint.current?.focus();
  }, [count]);
  if (count === 0)
    return (
      <p ref={hint} tabIndex={-1} className="text-sm text-muted-foreground">
        Marque en la lista los activos cuyas etiquetas quiera imprimir.
      </p>
    );
  return (
    <section
      aria-labelledby="labels-title"
      className="flex flex-col items-start gap-3 rounded-lg border p-3"
    >
      <h2 id="labels-title" className="font-medium">
        Etiquetas
      </h2>
      <p role="status" className="text-sm">
        {count === 1 ? "1 activo elegido." : `${count} activos elegidos.`}
      </p>
      <LabelPrinter selection={{ assetIds }} blocked={tooManyLabels(count)} />
      <Button
        variant="outline"
        className="h-10"
        onClick={() => {
          cleared.current = true;
          onClear();
        }}
      >
        Quitar selección
      </Button>
    </section>
  );
}
