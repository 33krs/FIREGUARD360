import {
  useIsMutating,
  useMutation,
  useQueryClient,
} from "@tanstack/react-query";
import { useEffect, useRef, useState, type SubmitEvent } from "react";
import { Button } from "#components/ui/button";
import { Input } from "#components/ui/input";
import { Field } from "../components/field.tsx";
import { Problem } from "../components/problem.tsx";
import { dayOf } from "../inventory/assets/asset-decommission.ts";
import type { FieldErrors } from "../inventory/form.ts";
import { useOrganization } from "../organizations/organization-layout.tsx";
import { cancelOrder, completeOrder, orderKey } from "./maintenance-store.ts";
import { orderProblem } from "./messages.ts";
import { readCompletionForm, type Order } from "./order.ts";

type Mode = "complete" | "cancel";

/**
 * What can be done with an open order: mark it as done, on the day it was, or
 * cancel it. Both close it for good. What was done is said by `said`, which
 * outlives this order: once it is closed it leaves the list it was in.
 */
export function OrderActions({
  order,
  said,
  failed,
}: {
  order: Order;
  said: (message: string) => void;
  /** What went wrong, for when the order has left the screen by then. */
  failed: (orderId: string, message: string) => void;
}) {
  const client = useQueryClient();
  const { accountId, organization } = useOrganization();
  const [mode, setMode] = useState<Mode>();
  // Undefined until one was closed, so that only closing moves the focus back.
  const [back, setBack] = useState<Mode>();
  const form = useRef<HTMLFormElement>(null);
  // Set at once, unlike the state of the mutation: a double click sends once.
  const sending = useRef(false);
  const [wrong, setWrong] = useState<FieldErrors>({});
  const [today] = useState(() => dayOf(new Date()));
  const key = orderKey(organization.id, order.assetId);
  const where = `${order.assetCode} — ${order.assetName}`;
  // Callbacks given here, and not to `mutate`, still run when the order has
  // left the screen by the time the answer arrives.
  const complete = useMutation({
    mutationKey: [...key, "complete", order.id],
    mutationFn: (body: Record<string, unknown>) =>
      completeOrder(client, organization.id, {
        account: accountId,
        orderId: order.id,
        body,
      }),
    onSuccess: () =>
      said(`Se marcó como realizada la orden de ${order.assetCode}.`),
    onError: (error) =>
      failed(order.id, orderProblem(error, "complete").message),
  });
  const cancel = useMutation({
    mutationKey: [...key, "cancel", order.id],
    mutationFn: () =>
      cancelOrder(client, organization.id, {
        account: accountId,
        orderId: order.id,
      }),
    onSuccess: () => said(`Se anuló la orden de ${order.assetCode}.`),
    onError: (error) => failed(order.id, orderProblem(error, "cancel").message),
  });
  // Asked of every change of this asset's orders, not only this screen's.
  const busy = useIsMutating({ mutationKey: key }) > 0;

  // The first field at fault takes the focus, which reads its message out.
  useEffect(() => {
    form.current?.querySelector<HTMLElement>("[aria-invalid=true]")?.focus();
  }, [wrong]);

  const close = (kind: Mode) => {
    setBack(kind);
    setMode(undefined);
    setWrong({});
    complete.reset();
    cancel.reset();
  };

  function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sending.current || busy) return;
    const element = event.currentTarget;
    const fields = new FormData(element);
    // A date typed only in part reads as empty; the browser knows better.
    const incomplete = Array.from(element.querySelectorAll("input"))
      .filter((input) => input.validity.badInput)
      .map((input) => input.name);
    const reading = readCompletionForm(
      (name) => String(fields.get(name) ?? ""),
      new Set(incomplete),
      dayOf(new Date()),
    );
    setWrong(reading.errors);
    complete.reset();
    if (Object.keys(reading.errors).length) return;
    sending.current = true;
    complete.mutate(reading.body, {
      onError: () => {
        sending.current = false;
      },
    });
  }

  function annul() {
    if (sending.current || busy) return;
    sending.current = true;
    cancel.mutate(undefined, {
      onError: () => {
        sending.current = false;
      },
    });
  }

  if (mode === "complete")
    return (
      <form
        ref={form}
        aria-label={`Marcar como realizada la orden de ${where}`}
        className="flex flex-col gap-3"
        noValidate
        onSubmit={submit}
      >
        <Field
          id={`done-on-${order.id}`}
          name="doneOn"
          label="Fecha en que se hizo"
          error={wrong.doneOn}
        >
          {(control) => (
            <Input
              {...control}
              type="date"
              autoFocus
              defaultValue={today}
              max={today}
              className="h-10"
            />
          )}
        </Field>
        {Object.keys(wrong).length > 0 && (
          <Problem message="No se marcó la orden. Revise los campos marcados." />
        )}
        {complete.error && (
          <Problem message={orderProblem(complete.error, "complete").message} />
        )}
        <div className="flex flex-wrap gap-2">
          {/* Stays focusable while sending, to keep the keyboard's place. */}
          <Button
            type="submit"
            className="h-10"
            disabled={busy}
            focusableWhenDisabled
          >
            {busy ? "Registrando…" : "Registrar"}
          </Button>
          <Button
            type="button"
            variant="outline"
            className="h-10"
            disabled={busy}
            onClick={() => close("complete")}
          >
            Cancelar
          </Button>
        </div>
      </form>
    );

  if (mode === "cancel")
    return (
      <div
        role="group"
        aria-label={`Anular la orden de ${where}`}
        className="flex flex-col gap-2"
      >
        <p className="text-sm">
          ¿Anular la orden de {order.assetCode}? Queda cerrada y no se puede
          reabrir ni marcar como realizada.
        </p>
        {cancel.error && (
          <Problem message={orderProblem(cancel.error, "cancel").message} />
        )}
        <div className="flex flex-wrap gap-2">
          <Button
            variant="destructive"
            className="h-10"
            onClick={annul}
            disabled={busy}
            focusableWhenDisabled
          >
            {busy ? "Anulando…" : "Anular la orden"}
          </Button>
          <Button
            variant="outline"
            className="h-10"
            disabled={busy}
            onClick={() => close("cancel")}
          >
            No anular
          </Button>
        </div>
      </div>
    );

  return (
    <div className="flex flex-wrap gap-2">
      <Button
        autoFocus={back === "complete"}
        className="h-10"
        onClick={() => {
          sending.current = false;
          setMode("complete");
        }}
      >
        Marcar realizada<span className="sr-only"> {where}</span>
      </Button>
      <Button
        autoFocus={back === "cancel"}
        variant="outline"
        className="h-10"
        onClick={() => {
          sending.current = false;
          setMode("cancel");
        }}
      >
        Anular<span className="sr-only"> {where}</span>
      </Button>
    </div>
  );
}
