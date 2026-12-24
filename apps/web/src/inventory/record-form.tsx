// What the forms of the inventory share: sending once, keeping what was typed
// when it fails, saying why, and where the focus goes.
import {
  useMutation,
  useQueryClient,
  type QueryClient,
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
import { LinkButton } from "../components/link-button.tsx";
import { Problem } from "../components/problem.tsx";
import { useOrganization } from "../organizations/organization-layout.tsx";
import type { FieldErrors, FormReading, Typed } from "./form.ts";
import { inventoryKey, saveRecord } from "./inventory-store.ts";
import { saveProblem, type Collection, type SaveProblem } from "./messages.ts";

/** What is typed in a form, once it was read. */
interface Typing {
  /** Whose screen it was typed on. */
  account: string;
  id?: string;
  body: Record<string, unknown>;
}

/**
 * Where a form that is not of the inventory's collections saves: what it
 * sends, what it says when that fails, and who it is offered to.
 */
export interface Destination {
  save: (
    client: QueryClient,
    organizationId: string,
    typing: Typing,
  ) => Promise<unknown>;
  problem: (error: unknown, editing: boolean) => SaveProblem;
  /** Whether the role is offered saving; the API decides. */
  allowed: boolean;
  /** What is said when the role no longer is. */
  forbidden: string;
}

type RecordFormProps = {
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
} & (
  | { collection: Collection; destination?: undefined }
  | { destination: Destination; collection?: undefined }
);

export function RecordForm(props: RecordFormProps) {
  const { id, read, after, notice, cancel, children, destination } = props;
  const client = useQueryClient();
  const navigate = useNavigate();
  const { accountId, organization, canManage } = useOrganization();
  const allowed = destination ? destination.allowed : canManage;
  const form = useRef<HTMLFormElement>(null);
  // Set at once, unlike the state of the mutation: a double click sends once.
  const sending = useRef(false);
  const [wrong, setWrong] = useState<FieldErrors>({});
  const save = useMutation({
    mutationFn: (typing: Typing) =>
      props.destination
        ? props.destination.save(client, organization.id, typing)
        : saveRecord(client, organization.id, {
            ...typing,
            collection: props.collection,
          }),
    // Read again before going on, so that what follows shows the change.
    onSuccess: () =>
      client.invalidateQueries({ queryKey: inventoryKey(organization.id) }),
  });
  const refused = save.error
    ? props.destination
      ? props.destination.problem(save.error, id !== undefined)
      : saveProblem(save.error, props.collection, id !== undefined)
    : undefined;
  const errors = refused?.field ? { [refused.field]: refused.message } : wrong;
  const marked = Object.keys(errors).length > 0;

  // The first field at fault takes the focus, which reads its message out.
  useEffect(() => {
    form.current?.querySelector<HTMLElement>("[aria-invalid=true]")?.focus();
  }, [wrong, save.error]);

  function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sending.current || !allowed) return;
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
      { account: accountId, id, body: reading.body },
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
      {!allowed && (
        <Problem
          message={
            destination
              ? destination.forbidden
              : "Su rol ya no permite hacer cambios en el inventario."
          }
        />
      )}
      <div className="flex flex-wrap gap-2">
        {/* Stays focusable while sending, so the keyboard keeps its place. */}
        <Button
          type="submit"
          className="h-10"
          disabled={save.isPending || !allowed}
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
