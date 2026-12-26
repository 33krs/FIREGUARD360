import {
  useIsMutating,
  useMutation,
  useQuery,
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
import { Field } from "../../components/field.tsx";
import { Problem } from "../../components/problem.tsx";
import { Select } from "../../components/select.tsx";
import { useOrganization } from "../../organizations/organization-layout.tsx";
import type { FieldErrors, FormReading, Typed } from "../form.ts";
import {
  cartsQuery,
  movementKey,
  peopleQuery,
  placesQuery,
  recordMovement,
} from "../inventory-store.ts";
import { Pending } from "../load-state.tsx";
import { movementProblem } from "../messages.ts";
import type { Movement, MovementKind } from "../movements/movement.ts";
import {
  operationFor,
  readAssignment,
  readReturn,
  readTransfer,
  type Attempt,
} from "../movements/movement-form.ts";
import { rutLabel, type Person } from "../people/person.ts";
import type { Place } from "../places/place.ts";
import type { Asset } from "./asset.ts";
import { dayOf } from "./asset-decommission.ts";
import { LocationFields } from "./location-fields.tsx";

interface FormProps {
  asset: Asset;
  cancel: () => void;
  recorded: (movement: Movement) => void;
}

/**
 * What the three forms share: sending once, keeping what was typed when it
 * fails, saying why, and the operation a retry is sent under. The form reads
 * the asset, its movements and the holdings again before it is closed, so that
 * what follows shows the movement.
 */
function MovementForm({
  kind,
  asset,
  title,
  intro,
  submitLabel,
  read,
  blocked,
  cancel,
  recorded,
  children,
}: FormProps & {
  kind: MovementKind;
  title: string;
  intro: string;
  submitLabel: string;
  read: (typed: Typed, form: HTMLFormElement) => FormReading;
  /** Why nothing can be recorded, when nothing can. */
  blocked?: string;
  children: (errors: FieldErrors) => ReactNode;
}) {
  const client = useQueryClient();
  const { accountId, organization, canRecordMovements } = useOrganization();
  const form = useRef<HTMLFormElement>(null);
  // Set at once, unlike the state of the mutation: a double click sends once.
  const sending = useRef(false);
  // What was sent last, and under which operation: the same request sent again
  // is a retry, which the API records once.
  const attempt = useRef<Attempt>(undefined);
  const [wrong, setWrong] = useState<FieldErrors>({});
  const key = movementKey(organization.id, asset.id);
  const record = useMutation({
    mutationKey: [...key, kind],
    mutationFn: (body: Record<string, unknown>) =>
      recordMovement(client, organization.id, {
        account: accountId,
        assetId: asset.id,
        body,
      }),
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
    if (sending.current || busy || blocked || !canRecordMovements) return;
    const element = event.currentTarget;
    const fields = new FormData(element);
    const reading = read((name) => String(fields.get(name) ?? ""), element);
    setWrong(reading.errors);
    record.reset();
    if (Object.keys(reading.errors).length) return;
    const operation = operationFor(attempt.current, reading.body, () =>
      crypto.randomUUID(),
    );
    attempt.current = operation;
    sending.current = true;
    record.mutate(
      { operationId: operation.operationId, ...reading.body },
      {
        // Neither runs once the form is gone, so a late answer leads nowhere.
        onSuccess: recorded,
        onError: () => {
          sending.current = false;
        },
      },
    );
  }

  const marked = Object.keys(wrong).length > 0;
  return (
    <form
      ref={form}
      aria-labelledby="movement-title"
      className="flex w-full flex-col gap-4"
      noValidate
      onSubmit={submit}
    >
      <h3 id="movement-title" className="font-medium">
        {title}
      </h3>
      <p className="text-sm">{intro}</p>
      {children(wrong)}
      <Field
        name="note"
        label="Nota"
        hint="Opcional. Hasta 500 caracteres. No escriba nombres ni RUT: queda en el historial y no se puede borrar."
        error={wrong.note}
      >
        {(control) => <Textarea {...control} />}
      </Field>
      {marked && (
        <Problem message="No se registró el movimiento. Revise los campos marcados." />
      )}
      {record.error && (
        <Problem message={movementProblem(record.error, kind)} />
      )}
      {!canRecordMovements && (
        <Problem message="Su rol ya no permite registrar movimientos." />
      )}
      {blocked && <p className="text-sm text-muted-foreground">{blocked}</p>}
      <div className="flex flex-wrap gap-2">
        {/* Stays focusable while sending, to keep the keyboard's place. */}
        <Button
          type="submit"
          className="h-10"
          disabled={busy || !!blocked || !canRecordMovements}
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

/** Read again when a form opens, so that what is chosen from is current. */
const fresh = { refetchOnMount: "always" } as const;

const isFresh = (query: { isFetchedAfterMount: boolean; data?: unknown }) =>
  query.isFetchedAfterMount && query.data !== undefined;

/** Gives the asset to a person who is active. */
export function AssignForm(props: FormProps) {
  const { organization } = useOrganization();
  const people = useQuery({ ...peopleQuery(organization.id), ...fresh });
  // Only the active ones may receive material.
  return isFresh(people) && people.data ? (
    <AssignFields
      {...props}
      people={people.data.filter(({ active }) => active)}
    />
  ) : (
    <Pending queries={[people]} />
  );
}

function AssignFields({
  people,
  ...props
}: FormProps & {
  /** The people who may receive material: the active ones. */
  people: Person[];
}) {
  const [today] = useState(() => dayOf(new Date()));
  return (
    <MovementForm
      {...props}
      kind="assignment"
      title="Asignar este activo"
      intro="El activo queda a cargo de la persona, en el lugar donde está, hasta que se devuelva. Mientras tanto no se puede trasladar ni dar de baja."
      submitLabel="Registrar asignación"
      blocked={
        people.length
          ? undefined
          : "No hay personas activas a quienes asignarlo. Una persona inactiva no recibe material nuevo."
      }
      read={(typed, form) => {
        // A day typed only in part reads as empty; the browser knows better.
        const incomplete = Array.from(form.querySelectorAll("input"))
          .filter((input) => input.validity.badInput)
          .map((input) => input.name);
        return readAssignment(typed, new Set(incomplete), dayOf(new Date()));
      }}
    >
      {(errors) => (
        <>
          <Field name="personId" label="Persona" error={errors.personId}>
            {(control) => (
              <Select {...control} required autoFocus>
                <NativeSelectOption value="">
                  Elija una persona
                </NativeSelectOption>
                {people.map(({ id, name, rut }) => (
                  <NativeSelectOption key={id} value={id}>
                    {name} ({rutLabel(rut)})
                  </NativeSelectOption>
                ))}
              </Select>
            )}
          </Field>
          <Field
            name="dueOn"
            label="Fecha de devolución"
            hint="Opcional. No puede ser anterior a hoy."
            error={errors.dueOn}
          >
            {(control) => (
              <Input
                {...control}
                type="date"
                min={today}
                max="9999-12-31"
                className="h-10"
              />
            )}
          </Field>
        </>
      )}
    </MovementForm>
  );
}

/** What a form that moves the asset needs to know of where it may go. */
interface MovingProps extends FormProps {
  /** A cart is Material Mayor: it goes to a place, never inside a cart. */
  isCart: boolean;
  /** The categories whose assets may hold others. */
  cartCategoryIds: string[];
}

/**
 * The places and the carts a form chooses among, read again when it opens. The
 * asset itself is no destination.
 */
function Destinations({
  asset,
  cartCategoryIds,
  children,
}: Pick<MovingProps, "asset" | "cartCategoryIds"> & {
  children: (places: Place[], carts: Asset[]) => ReactNode;
}) {
  const { organization } = useOrganization();
  const places = useQuery({ ...placesQuery(organization.id), ...fresh });
  const carts = useQuery({
    ...cartsQuery(organization.id, cartCategoryIds),
    ...fresh,
  });
  return isFresh(places) && isFresh(carts) && places.data && carts.data ? (
    children(
      places.data,
      carts.data.filter(({ id }) => id !== asset.id),
    )
  ) : (
    <Pending queries={[places, carts]} />
  );
}

/** Takes the asset back, where it was kept or where it is said to go. */
export function ReturnForm({ isCart, cartCategoryIds, ...props }: MovingProps) {
  return (
    <Destinations asset={props.asset} cartCategoryIds={cartCategoryIds}>
      {(places, carts) => (
        <MovementForm
          {...props}
          kind="return"
          title="Devolver este activo"
          intro="El activo vuelve a estar disponible. Si no elige otro lugar, queda donde estaba."
          submitLabel="Registrar devolución"
          read={readReturn}
        >
          {(errors) => (
            <LocationFields
              places={places}
              carts={carts}
              errors={errors}
              legend="¿Dónde queda?"
              kept
              cartsAllowed={!isCart}
              autoFocus
            />
          )}
        </MovementForm>
      )}
    </Destinations>
  );
}

/** Moves the asset to a place or into a cart, which is recorded. */
export function TransferForm({
  isCart,
  cartCategoryIds,
  ...props
}: MovingProps) {
  return (
    <Destinations asset={props.asset} cartCategoryIds={cartCategoryIds}>
      {(places, carts) => (
        <MovementForm
          {...props}
          kind="transfer"
          title="Trasladar este activo"
          intro="El traslado queda en el historial. Si es un carro, su contenido va con él."
          submitLabel="Registrar traslado"
          read={readTransfer}
        >
          {(errors) => (
            <LocationFields
              places={places}
              carts={carts}
              errors={errors}
              legend="Destino"
              cartsAllowed={!isCart}
              autoFocus
            />
          )}
        </MovementForm>
      )}
    </Destinations>
  );
}
