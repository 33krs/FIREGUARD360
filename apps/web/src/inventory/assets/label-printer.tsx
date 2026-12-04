import { useMutation, useQueryClient } from "@tanstack/react-query";
import { cn } from "cn";
import { type RefObject, useEffect, useId, useRef, useState } from "react";
import { NativeSelectOption } from "#components/ui/native-select";
import { Button, buttonVariants } from "#components/ui/button";
import { Field } from "../../components/field.tsx";
import { Problem } from "../../components/problem.tsx";
import { Select } from "../../components/select.tsx";
import { useOrganization } from "../../organizations/organization-layout.tsx";
import { makeLabels } from "../inventory-store.ts";
import { labelProblem } from "../messages.ts";
import {
  DEFAULT_LABEL_SIZE,
  LABEL_SIZES,
  type LabelSelection,
  type LabelSize,
} from "./labels.ts";

const FILE = "etiquetas.pdf";

/**
 * The way to save the document, said as soon as it is there. The keyboard is
 * taken to it unless the person went on to something else while waiting.
 */
function Download({
  file,
  asker,
}: {
  file: Blob;
  /** Where the document was asked for. */
  asker: RefObject<HTMLDivElement | null>;
}) {
  const [address, setAddress] = useState<string>();
  const link = useRef<HTMLAnchorElement>(null);
  // The address holds the document in memory until it is let go.
  useEffect(() => {
    const made = URL.createObjectURL(file);
    setAddress(made);
    return () => URL.revokeObjectURL(made);
  }, [file]);
  useEffect(() => {
    if (!address) return;
    const at = document.activeElement;
    // Some browsers leave the focus on the page when a button is clicked.
    if (at === document.body || asker.current?.contains(at))
      link.current?.focus();
  }, [address, asker]);
  if (!address) return null;
  return (
    <div className="flex flex-col items-start gap-2 rounded-lg border p-3 text-sm">
      <p role="status">Las etiquetas están listas.</p>
      <a
        ref={link}
        href={address}
        download={FILE}
        // Merged, so that the variant's border wins over the base one.
        className={cn(buttonVariants({ variant: "outline" }), "h-10")}
      >
        Descargar {FILE}
      </a>
      <p>
        Imprima a tamaño real (100 %), sin «ajustar a la página», para que cada
        QR salga del tamaño elegido.
      </p>
    </div>
  );
}

/**
 * Makes the PDF of the labels of a selection, in the size asked for, and offers
 * it to be saved. Nothing changes on the server.
 */
export function LabelPrinter({
  selection,
  blocked,
}: {
  selection: LabelSelection;
  /** Why nothing can be asked for this selection, when nothing can. */
  blocked?: string;
}) {
  const client = useQueryClient();
  const { accountId, organization } = useOrganization();
  const id = useId();
  const [size, setSize] = useState<LabelSize>(DEFAULT_LABEL_SIZE);
  // Set at once, unlike the state of the mutation: a double click sends once.
  const sending = useRef(false);
  const root = useRef<HTMLDivElement>(null);
  // What was asked, so that its answer is not offered for something else.
  const wanted = JSON.stringify([size, selection]);
  const sheet = useMutation({
    // The document is not kept once the screen is left.
    gcTime: 0,
    mutationFn: (asked: string) => {
      const [side, what] = JSON.parse(asked) as [LabelSize, LabelSelection];
      return makeLabels(client, organization.id, {
        account: accountId,
        size: side,
        selection: what,
      });
    },
    onSettled: () => {
      sending.current = false;
    },
  });
  const current = sheet.variables === wanted;
  // An answer to what is no longer asked is let go. Otherwise, going back to it
  // would offer the old document again and take the keyboard to it.
  const stale = !current && !sheet.isIdle && !sheet.isPending;
  const { reset } = sheet;
  useEffect(() => {
    if (stale) reset();
  }, [stale, reset]);

  function send() {
    if (sending.current || blocked) return;
    sending.current = true;
    sheet.mutate(wanted);
  }

  return (
    <div ref={root} className="flex flex-col items-start gap-3">
      <div className="flex flex-wrap items-end gap-3">
        <div className="w-40">
          <Field name={id} label="Tamaño del QR">
            {(control) => (
              <Select
                {...control}
                value={size}
                onChange={(event) =>
                  setSize(Number(event.target.value) as LabelSize)
                }
              >
                {LABEL_SIZES.map((side) => (
                  <NativeSelectOption key={side} value={side}>
                    {side} × {side} cm
                  </NativeSelectOption>
                ))}
              </Select>
            )}
          </Field>
        </div>
        {/* Stays focusable while waiting, to keep the keyboard's place. */}
        <Button
          className="h-10"
          onClick={send}
          disabled={sheet.isPending || !!blocked}
          focusableWhenDisabled
        >
          {sheet.isPending ? "Generando…" : "Generar etiquetas"}
        </Button>
      </div>
      {blocked && <p className="text-sm text-muted-foreground">{blocked}</p>}
      {current && sheet.data && <Download file={sheet.data} asker={root} />}
      {current && sheet.error && (
        <Problem message={labelProblem(sheet.error, selection)} />
      )}
    </div>
  );
}
