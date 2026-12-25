import {
  useIsMutating,
  useMutation,
  useQueryClient,
} from "@tanstack/react-query";
import {
  useEffect,
  useRef,
  useState,
  type ReactNode,
  type SubmitEvent,
} from "react";
import { useNavigate } from "react-router";
import { Button } from "#components/ui/button";
import { Input } from "#components/ui/input";
import { Textarea } from "#components/ui/textarea";
import { Field } from "../../components/field.tsx";
import { Problem } from "../../components/problem.tsx";
import { useOrganization } from "../../organizations/organization-layout.tsx";
import type { FieldErrors } from "../form.ts";
import {
  assetEndKey,
  decommissionAsset,
  inventoryKey,
} from "../inventory-store.ts";
import { decommissionProblem } from "../messages.ts";
import type { Asset } from "./asset.ts";
import { dayOf, readDecommissionForm } from "./asset-decommission.ts";

/** The form that retires an asset for good. */
export function DecommissionForm({
  asset,
  cancel,
  children,
}: {
  asset: Asset;
  cancel: () => void;
  /** What stands before the buttons. */
  children?: ReactNode;
}) {
  const client = useQueryClient();
  const navigate = useNavigate();
  const { accountId, organization, paths } = useOrganization();
  const form = useRef<HTMLFormElement>(null);
  // Set at once, unlike the state of the mutation: a double click sends once.
  const sending = useRef(false);
  const [wrong, setWrong] = useState<FieldErrors>({});
  const [today] = useState(() => dayOf(new Date()));
  const key = assetEndKey(organization.id, asset.id);
  const retire = useMutation({
    mutationKey: [...key, "decommission"],
    mutationFn: (body: Record<string, unknown>) =>
      decommissionAsset(client, organization.id, {
        account: accountId,
        assetId: asset.id,
        body,
      }),
    // Whatever happened, what the server holds now is what is shown. Not waited
    // for: the screen that follows is still to say what was done.
    onSettled: () => {
      void client.invalidateQueries({
        queryKey: inventoryKey(organization.id),
      });
    },
  });
  // Asked of every request, not only this screen's: one sent before the asset
  // was left and opened again is still under way.
  const busy = useIsMutating({ mutationKey: key }) > 0;

  // The first field at fault takes the focus, which reads its message out.
  useEffect(() => {
    form.current?.querySelector<HTMLElement>("[aria-invalid=true]")?.focus();
  }, [wrong]);

  function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sending.current || busy) return;
    const element = event.currentTarget;
    const fields = new FormData(element);
    // A date typed only in part reads as empty; the browser knows better.
    const incomplete = Array.from(element.querySelectorAll("input"))
      .filter((input) => input.validity.badInput)
      .map((input) => input.name);
    const reading = readDecommissionForm(
      (name) => String(fields.get(name) ?? ""),
      new Set(incomplete),
      { today: dayOf(new Date()), acquisitionDate: asset.acquisitionDate },
    );
    setWrong(reading.errors);
    retire.reset();
    if (Object.keys(reading.errors).length) return;
    sending.current = true;
    retire.mutate(reading.body, {
      // Neither runs once the form is gone, so a late answer leads nowhere.
      onSuccess: () =>
        navigate(paths.asset(asset.id), {
          replace: true,
          state: { notice: "Se registró la baja del activo." },
        }),
      onError: () => {
        sending.current = false;
      },
    });
  }

  return (
    <form
      ref={form}
      aria-labelledby="decommission-title"
      className="flex w-full flex-col gap-4"
      noValidate
      onSubmit={submit}
    >
      <h3 id="decommission-title" className="font-medium">
        Dar de baja este activo
      </h3>
      <p className="text-sm">
        La baja es definitiva: el activo se conserva en el historial, pero ya no
        se podrá editar ni volver a otro estado, y su código seguirá ocupado.
      </p>
      <Field
        name="decommissionedOn"
        label="Fecha de la baja"
        error={wrong.decommissionedOn}
      >
        {(control) => (
          <Input
            {...control}
            type="date"
            autoFocus
            defaultValue={today}
            min={asset.acquisitionDate ?? "1000-01-01"}
            max={today}
            className="h-10"
          />
        )}
      </Field>
      <Field
        name="decommissionReason"
        label="Motivo"
        hint="Hasta 500 caracteres. No escriba nombres ni RUT: no se puede borrar."
        error={wrong.decommissionReason}
      >
        {(control) => <Textarea {...control} />}
      </Field>
      {children}
      {Object.keys(wrong).length > 0 && (
        <Problem message="No se registró la baja. Revise los campos marcados." />
      )}
      {retire.error && <Problem message={decommissionProblem(retire.error)} />}
      <div className="flex flex-wrap gap-2">
        {/* Stays focusable while sending, to keep the keyboard's place. */}
        <Button
          type="submit"
          variant="destructive"
          className="h-10"
          disabled={busy || retire.isSuccess}
          focusableWhenDisabled
        >
          {busy
            ? "Registrando…"
            : retire.isSuccess
              ? "Baja registrada"
              : "Dar de baja"}
        </Button>
        <Button
          type="button"
          variant="outline"
          className="h-10"
          onClick={cancel}
          disabled={busy || retire.isSuccess}
        >
          Cancelar
        </Button>
      </div>
    </form>
  );
}
