import { useIsMutating, useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Button } from "#components/ui/button";
import { useOrganization } from "../../organizations/organization-layout.tsx";
import {
  cartsQuery,
  movementKey,
  movementsQuery,
  peopleQuery,
} from "../inventory-store.ts";
import { LoadProblem } from "../load-state.tsx";
import {
  availableMovements,
  formatMoment,
  holderText,
  movementText,
  type MovementKind,
} from "../movements/movement.ts";
import { Notice } from "../saved-notice.tsx";
import { placeEntries, type Place } from "../places/place.ts";
import { locationOf, type Asset } from "./asset.ts";
import { AssignForm, ReturnForm, TransferForm } from "./movement-forms.tsx";

const RECORDED: Record<MovementKind, string> = {
  assignment: "Se registró la asignación.",
  return: "Se registró la devolución.",
  transfer: "Se registró el traslado.",
};

/**
 * Who holds the asset, what may be done with it, and everything that happened
 * to it, newest first. Assigning, returning and moving are for the roles that
 * record movements, and only what the API would accept is offered.
 */
export function AssetMovements({
  asset,
  isCart,
  cartCategoryIds,
  places,
}: {
  asset: Asset;
  /** A cart is Material Mayor: it is moved, never assigned. */
  isCart: boolean;
  /** The categories whose assets may hold others. */
  cartCategoryIds: string[];
  places: Place[];
}) {
  const { organization, canRecordMovements } = useOrganization();
  const history = useQuery(movementsQuery(organization.id, asset.id));
  const people = useQuery(peopleQuery(organization.id));
  const carts = useQuery(cartsQuery(organization.id, cartCategoryIds));
  const [open, setOpen] = useState<MovementKind>();
  // Undefined until one was closed, so that only closing moves the focus back.
  const [back, setBack] = useState<MovementKind>();
  // What was recorded, said once; its number says it again for the next one.
  const [done, setDone] = useState<{ kind: MovementKind; number: number }>();
  const busy =
    useIsMutating({ mutationKey: movementKey(organization.id, asset.id) }) > 0;

  const holder = history.data?.holder ?? null;
  const available = availableMovements({
    state: asset.state,
    isCart,
    holder,
  });
  const show = canRecordMovements && !open;

  const placeNames = new Map(
    placeEntries(places).map(({ id, path }) => [id, path]),
  );
  const containers = new Map((carts.data ?? []).map((cart) => [cart.id, cart]));
  const personNames = new Map(
    (people.data ?? []).map(({ id, name }) => [id, name]),
  );
  const person = (id: string | null) =>
    (id && personNames.get(id)) || "una persona";
  const where = (whereabouts: Parameters<typeof locationOf>[0]) =>
    locationOf(whereabouts, placeNames, containers);

  const close = (kind: MovementKind) => () => {
    setBack(kind);
    setOpen(undefined);
  };
  const recorded = (kind: MovementKind) => () => {
    setBack(undefined);
    setOpen(undefined);
    setDone((last) => ({ kind, number: (last?.number ?? 0) + 1 }));
  };
  const ask = (kind: MovementKind) => {
    setDone(undefined);
    setOpen(kind);
  };
  const formProps = (kind: MovementKind) => ({
    asset,
    cancel: close(kind),
    recorded: recorded(kind),
  });

  return (
    <section
      aria-labelledby="movements-title"
      className="flex flex-col items-start gap-3"
    >
      <h2 id="movements-title" className="font-medium">
        Movimientos
      </h2>
      <LoadProblem queries={[history, people, carts]} />
      {!history.data ? (
        // Reading it failed, which the problem above says, or it is on its way.
        !history.isError && <p role="status">Cargando…</p>
      ) : (
        <>
          <p>
            {holder
              ? holderText(holder, personNames.get(holder.personId))
              : "No está asignado a nadie."}
          </p>
          {done && !open && (
            <Notice key={done.number} message={RECORDED[done.kind]} />
          )}
          {show && (
            <div className="flex flex-wrap gap-2">
              {available.assign && (
                <Button
                  autoFocus={back === "assignment"}
                  className="h-10"
                  disabled={busy}
                  focusableWhenDisabled
                  onClick={() => ask("assignment")}
                >
                  Asignar
                </Button>
              )}
              {available.giveBack && (
                <Button
                  autoFocus={back === "return"}
                  className="h-10"
                  disabled={busy}
                  focusableWhenDisabled
                  onClick={() => ask("return")}
                >
                  Devolver
                </Button>
              )}
              {available.transfer && (
                <Button
                  autoFocus={back === "transfer"}
                  className="h-10"
                  disabled={busy}
                  focusableWhenDisabled
                  onClick={() => ask("transfer")}
                >
                  Trasladar
                </Button>
              )}
            </div>
          )}
          {/* The form stays until its answer, even if the asset has changed. */}
          {open === "assignment" && <AssignForm {...formProps("assignment")} />}
          {open === "return" && (
            <ReturnForm
              {...formProps("return")}
              isCart={isCart}
              cartCategoryIds={cartCategoryIds}
            />
          )}
          {open === "transfer" && (
            <TransferForm
              {...formProps("transfer")}
              isCart={isCart}
              cartCategoryIds={cartCategoryIds}
            />
          )}
          <h3 className="text-sm font-medium">Historial</h3>
          {history.data.movements.length ? (
            <ol
              aria-label="Historial de movimientos"
              className="flex w-full flex-col divide-y rounded-lg border"
            >
              {history.data.movements.map((movement) => {
                const { title, detail } = movementText(movement, {
                  person,
                  where,
                });
                return (
                  <li key={movement.id} className="flex flex-col gap-1 p-3">
                    <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                      <span className="font-medium">{title}</span>
                      <time
                        dateTime={movement.recordedAt}
                        className="text-sm text-muted-foreground"
                      >
                        {formatMoment(movement.recordedAt)}
                      </time>
                    </div>
                    <p className="wrap-anywhere">{detail}</p>
                    {movement.note && (
                      <p className="text-sm whitespace-pre-line text-muted-foreground wrap-anywhere">
                        {movement.note}
                      </p>
                    )}
                  </li>
                );
              })}
            </ol>
          ) : (
            <p className="text-sm text-muted-foreground">
              Todavía no hay movimientos.
            </p>
          )}
        </>
      )}
    </section>
  );
}
