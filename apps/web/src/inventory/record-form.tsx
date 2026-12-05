// What the forms of the inventory share: sending once, keeping what was typed
// when it fails, saying why, and where the focus goes.
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  useEffect,
  useRef,
  useState,
  type ReactNode,
  type SubmitEvent,
} from "react";
import { useNavigate } from "react-router";
import { Button } from "#components/ui/button";
import { LinkButton } from "../components/link-button.tsx";
import { Problem } from "../components/problem.tsx";
import { useOrganization } from "../organizations/organization-layout.tsx";
import type { FieldErrors, FormReading, Typed } from "./form.ts";
import { inventoryKey, saveRecord, type Change } from "./inventory-store.ts";
import { saveProblem, type Collection } from "./messages.ts";

interface RecordFormProps {
  collection: Collection;
  /** The record to change; left out to create one. */
  id?: string;
  read: (typed: Typed, form: HTMLFormElement) => FormReading;
  /** Where a successful save leads, given what the API answered. */
  after: (saved: unknown) => string;
  /** What is said there. */
  notice: string;
  cancel: string;
  /** The fields, given what is wrong with each. */
  children: (errors: FieldErrors) => ReactNode;
}

export function RecordForm(props: RecordFormProps) {
  const { collection, id, read, after, notice, cancel, children } = props;
  const client = useQueryClient();
  const navigate = useNavigate();
  const { accountId, organization, canManage } = useOrganization();
  const form = useRef<HTMLFormElement>(null);
  // Set at once, unlike the state of the mutation: a double click sends once.
  const sending = useRef(false);
  const [wrong, setWrong] = useState<FieldErrors>({});
  const save = useMutation({
    mutationFn: (change: Change) => saveRecord(client, organization.id, change),
    // Read again before going on, so that what follows shows the change.
    onSuccess: () =>
      client.invalidateQueries({ queryKey: inventoryKey(organization.id) }),
  });
  const refused = save.error
    ? saveProblem(save.error, collection, id !== undefined)
    : undefined;
  const errors = refused?.field ? { [refused.field]: refused.message } : wrong;
  const marked = Object.keys(errors).length > 0;

  // The first field at fault takes the focus, which reads its message out.
  useEffect(() => {
    form.current?.querySelector<HTMLElement>("[aria-invalid=true]")?.focus();
  }, [wrong, save.error]);

  function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sending.current || !canManage) return;
    const element = event.currentTarget;
    const fields = new FormData(element);
    const reading = read((name) => String(fields.get(name) ?? ""), element);
    setWrong(reading.errors);
    save.reset();
    if (Object.keys(reading.errors).length) return;
    if (id && !Object.keys(reading.body).length) {
      const state = { notice: "No había cambios que guardar." };
      void navigate(cancel, { replace: true, state });
      return;
    }
    sending.current = true;
    save.mutate(
      { account: accountId, collection, id, body: reading.body },
      {
        // Neither runs once the form is gone, so a late answer leads nowhere.
        onSuccess: (saved) =>
          navigate(after(saved), { replace: true, state: { notice } }),
        onError: () => {
          sending.current = false;
        },
      },
    );
  }

  return (
    <form
      ref={form}
      className="flex flex-col gap-6"
      noValidate
      onSubmit={submit}
    >
      {children(errors)}
      {marked && (
        <Problem message="No se guardó. Revise los campos marcados." />
      )}
      {refused && !refused.field && <Problem message={refused.message} />}
      {!canManage && (
        <Problem message="Su rol ya no permite hacer cambios en el inventario." />
      )}
      <div className="flex flex-wrap gap-2">
        {/* Stays focusable while sending, so the keyboard keeps its place. */}
        <Button
          type="submit"
          className="h-10"
          disabled={save.isPending || !canManage}
          focusableWhenDisabled
        >
          {save.isPending ? "Guardando…" : "Guardar"}
        </Button>
        <LinkButton to={cancel} replace variant="outline">
          Cancelar
        </LinkButton>
      </div>
    </form>
  );
}
