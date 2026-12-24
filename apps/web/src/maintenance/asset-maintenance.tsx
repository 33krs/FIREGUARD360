import { useIsMutating, useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Link } from "react-router";
import { Button } from "#components/ui/button";
import { LinkButton } from "../components/link-button.tsx";
import type { Asset } from "../inventory/assets/asset.ts";
import { LoadProblem } from "../inventory/load-state.tsx";
import { Notice } from "../inventory/saved-notice.tsx";
import { useOrganization } from "../organizations/organization-layout.tsx";
import { orderKey, plansQuery } from "./maintenance-store.ts";
import { OpenOrders } from "./open-orders.tsx";
import { DoneForm, SendForm } from "./order-forms.tsx";

type Form = "send" | "done";

const SAID: Record<Form, string> = {
  send: "Se envió el activo a mantención.",
  done: "Se registró la mantención realizada.",
};

/**
 * What has the asset in maintenance, and what to do about it: the orders that
 * are open, sending it to maintenance and recording a maintenance already done.
 * The last two are for the roles that manage maintenance, and only for an asset
 * that was not retired; the API decides again when it is sent.
 */
export function AssetMaintenance({ asset }: { asset: Asset }) {
  const { organization, paths, canMaintain } = useOrganization();
  const retired = asset.state === "DE_BAJA";
  const changing = canMaintain && !retired;
  const plans = useQuery({ ...plansQuery(organization.id), enabled: changing });
  const [open, setOpen] = useState<Form>();
  // Undefined until one was closed, so that only closing moves the focus back.
  const [back, setBack] = useState<Form>();
  // What was done, said once; its number says it again for the next one.
  const [done, setDone] = useState<{ form: Form; number: number }>();
  const busy =
    useIsMutating({ mutationKey: orderKey(organization.id, asset.id) }) > 0;
  // The plans that would have been done: active, and covering this asset.
  const covering = (plans.data ?? []).filter(
    (plan) =>
      plan.active &&
      (plan.assetId === asset.id || plan.categoryId === asset.categoryId),
  );

  const close = (form: Form) => () => {
    setBack(form);
    setOpen(undefined);
  };
  const sent = (form: Form) => () => {
    setBack(undefined);
    setOpen(undefined);
    setDone((last) => ({ form, number: (last?.number ?? 0) + 1 }));
  };
  const ask = (form: Form) => {
    setDone(undefined);
    setOpen(form);
  };
  const formProps = (form: Form) => ({
    asset,
    cancel: close(form),
    sent: sent(form),
  });

  return (
    <section
      aria-labelledby="maintenance-title"
      className="flex flex-col items-start gap-3"
    >
      <h2 id="maintenance-title" className="font-medium">
        Mantención
      </h2>
      <LoadProblem queries={[plans]} />
      <OpenOrders assetId={asset.id} empty="No tiene órdenes abiertas." />
      {done && !open && <Notice key={done.number} message={SAID[done.form]} />}
      {changing && !open && (
        <div className="flex flex-wrap gap-2">
          <Button
            autoFocus={back === "send"}
            className="h-10"
            disabled={busy}
            focusableWhenDisabled
            onClick={() => ask("send")}
          >
            Enviar a mantención
          </Button>
          {covering.length > 0 && (
            <Button
              autoFocus={back === "done"}
              variant="outline"
              className="h-10"
              disabled={busy}
              focusableWhenDisabled
              onClick={() => ask("done")}
            >
              Registrar mantención realizada
            </Button>
          )}
          <LinkButton to={paths.newPlanFor(asset.id)} variant="outline">
            Crear un plan para este activo
          </LinkButton>
        </div>
      )}
      {/* The form stays until its answer, even if the asset has changed. */}
      {open === "send" && <SendForm {...formProps("send")} />}
      {open === "done" && <DoneForm {...formProps("done")} plans={covering} />}
      <Link
        to={paths.ordersOf(asset.id)}
        className="inline-flex min-h-10 items-center underline underline-offset-4"
      >
        Ver el historial de órdenes
      </Link>
    </section>
  );
}
