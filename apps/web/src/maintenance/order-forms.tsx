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
import { Button } from "#components/ui/button";
import { Input } from "#components/ui/input";
import { NativeSelectOption } from "#components/ui/native-select";
import { Textarea } from "#components/ui/textarea";
import { Field } from "../components/field.tsx";
import { Problem } from "../components/problem.tsx";
import { Select } from "../components/select.tsx";
import type { Asset } from "../inventory/assets/asset.ts";
import { dayOf } from "../inventory/assets/asset-decommission.ts";
import type { FieldErrors, FormReading, Typed } from "../inventory/form.ts";
import { useOrganization } from "../organizations/organization-layout.tsx";
import { openOrder, orderKey } from "./maintenance-store.ts";
import { orderProblem, type OrderAction } from "./messages.ts";
import { readDoneForm, readSendForm } from "./order.ts";
import type { Plan } from "./plan.ts";

interface FormProps {
  asset: Asset;
  cancel: () => void;
  /** Called once the order was made and what is shown was read again. */
  sent: () => void;
}

/**
 * What the two forms share: sending once, keeping what was typed when it
 * fails, and saying why. A form that is sent again makes another order, so a
 * doubtful answer says to look before sending it again.
 */
function OrderForm({
  asset,
  action,
  title,
  intro,
  submitLabel,
  read,
  cancel,
  sent,
  children,
}: FormProps & {
  /** Opened, or recorded as already done: it is told apart when refused. */
  action: Extract<OrderAction, "open" | "record">;
  title: string;
  intro: string;
  submitLabel: string;
  read: (typed: Typed, incomplete: ReadonlySet<string>) => FormReading;
  children: (errors: FieldErrors) => ReactNode;
}) {
  const client = useQueryClient();
  const { accountId, organization, canMaintain } = useOrganization();
  const form = useRef<HTMLFormElement>(null);
  // Set at once, unlike the state of the mutation: a double click sends once.
  const sending = useRef(false);
  const [wrong, setWrong] = useState<FieldErrors>({});
  const key = orderKey(organization.id, asset.id);
  const send = useMutation({
    mutationKey: [...key, "open"],
    mutationFn: (body: Record<string, unknown>) =>
      openOrder(client, organization.id, { account: accountId, body }),
  });
  // Asked of every change of this asset's orders, not only this screen's.
  const busy = useIsMutating({ mutationKey: key }) > 0;

  // The first field at fault takes the focus, which reads its message out.
  useEffect(() => {
    form.current?.querySelector<HTMLElement>("[aria-invalid=true]")?.focus();
  }, [wrong]);

  function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sending.current || busy || !canMaintain) return;
    const element = event.currentTarget;
    const fields = new FormData(element);
    // A date typed only in part reads as empty; the browser knows better.
    const incomplete = Array.from(element.querySelectorAll("input"))
      .filter((input) => input.validity.badInput)
      .map((input) => input.name);
    const reading = read(
      (name) => String(fields.get(name) ?? ""),
      new Set(incomplete),
    );
    setWrong(reading.errors);
    send.reset();
    if (Object.keys(reading.errors).length) return;
    sending.current = true;
    send.mutate(reading.body, {
      // Neither runs once the form is gone, so a late answer leads nowhere.
      onSuccess: sent,
      onError: () => {
        sending.current = false;
      },
    });
  }

  return (
    <form
      ref={form}
      aria-labelledby="order-title"
      className="flex w-full flex-col gap-4"
      noValidate
      onSubmit={submit}
    >
      <h3 id="order-title" className="font-medium">
        {title}
      </h3>
      <p className="text-sm">{intro}</p>
      {children(wrong)}
      {Object.keys(wrong).length > 0 && (
        <Problem message="No se registró la orden. Revise los campos marcados." />
      )}
      {send.error && (
        <Problem message={orderProblem(send.error, action).message} />
      )}
      {!canMaintain && (
        <Problem message="Su rol ya no permite hacer cambios en las mantenciones." />
      )}
      <div className="flex flex-wrap gap-2">
        {/* Stays focusable while sending, to keep the keyboard's place. */}
        <Button
          type="submit"
          className="h-10"
          disabled={busy || !canMaintain}
          focusableWhenDisabled
        >
          {busy ? "Registrando…" : submitLabel}
        </Button>
        <Button
          type="button"
          variant="outline"
          className="h-10"
          onClick={cancel}
          disabled={busy}
        >
          Cancelar
        </Button>
      </div>
    </form>
  );
}

/** Sends the asset to maintenance: a corrective order, open, with its reason. */
export function SendForm(props: FormProps) {
  const { asset } = props;
  return (
    <OrderForm
      {...props}
      action="open"
      title="Enviar a mantención"
      intro="Se abre una orden y el activo queda en mantención hasta que se cierre la última que tenga abierta."
      submitLabel="Enviar a mantención"
      read={(typed) => readSendForm(typed, asset.id)}
    >
      {(errors) => (
        <Field
          name="reason"
          label="Motivo"
          hint="Qué falla o qué se va a hacer. Hasta 500 caracteres. No escriba nombres ni RUT."
          error={errors.reason}
        >
          {(control) => <Textarea {...control} autoFocus />}
        </Field>
      )}
    </OrderForm>
  );
}

/**
 * Records a maintenance that was already done, as of a plan that covers the
 * asset. The order is born closed, so the asset does not enter maintenance.
 */
export function DoneForm({ plans, ...props }: FormProps & { plans: Plan[] }) {
  const { asset } = props;
  const [today] = useState(() => dayOf(new Date()));
  return (
    <OrderForm
      {...props}
      action="record"
      title="Registrar mantención realizada"
      intro="Para algo que ya se hizo: queda cerrada y mueve la próxima fecha del plan. El activo no pasa a mantención."
      submitLabel="Registrar"
      read={(typed, incomplete) =>
        readDoneForm(typed, incomplete, {
          assetId: asset.id,
          today: dayOf(new Date()),
        })
      }
    >
      {(errors) => (
        <>
          <Field name="planId" label="Plan" error={errors.planId}>
            {(control) => (
              <Select {...control} defaultValue="" required autoFocus>
                <NativeSelectOption value="">Elija un plan</NativeSelectOption>
                {plans.map(({ id, name }) => (
                  <NativeSelectOption key={id} value={id}>
                    {name}
                  </NativeSelectOption>
                ))}
              </Select>
            )}
          </Field>
          <Field
            name="doneOn"
            label="Fecha en que se hizo"
            error={errors.doneOn}
          >
            {(control) => (
              <Input
                {...control}
                type="date"
                defaultValue={today}
                max={today}
                className="h-10"
              />
            )}
          </Field>
        </>
      )}
    </OrderForm>
  );
}
