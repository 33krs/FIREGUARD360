import {
  useIsMutating,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { useEffect, useRef, useState, type SubmitEvent } from "react";
import { Link } from "react-router";
import { Badge } from "#components/ui/badge";
import { Button } from "#components/ui/button";
import { Textarea } from "#components/ui/textarea";
import { Field } from "../components/field.tsx";
import { Problem } from "../components/problem.tsx";
import type { Asset } from "../inventory/assets/asset.ts";
import type { FieldErrors } from "../inventory/form.ts";
import { LoadProblem } from "../inventory/load-state.tsx";
import {
  operationFor,
  type Attempt,
} from "../inventory/movements/movement-form.ts";
import { useOrganization } from "../organizations/organization-layout.tsx";
import type { Checklist } from "./checklist.ts";
import {
  answerText,
  readInspectionForm,
  type Answer,
  type Inspection,
} from "./inspection.ts";
import {
  checklistQuery,
  inspectionKey,
  recordInspection,
} from "./maintenance-store.ts";
import { inspectionProblem } from "./messages.ts";

const ANSWERS: Answer[] = ["CUMPLE", "NO_CUMPLE", "NO_APLICA"];

/** The items of a checklist, each to answer and, when it is not met, to explain. */
function Items({
  checklist,
  errors,
}: {
  checklist: Checklist;
  errors: FieldErrors;
}) {
  return (
    <ol className="flex flex-col gap-4">
      {checklist.items.map((item, index) => {
        const error = errors[`answer-${index}`];
        const errorId = error ? `answer-${index}-error` : undefined;
        return (
          <li key={index} className="flex flex-col gap-3 rounded-lg border p-3">
            <fieldset
              className="flex flex-col gap-2"
              aria-describedby={errorId}
            >
              <legend className="flex flex-wrap items-center gap-2 font-medium wrap-anywhere">
                {index + 1}. {item.text}
                {item.critical && <Badge variant="outline">Crítico</Badge>}
              </legend>
              <div className="flex flex-wrap gap-x-4">
                {ANSWERS.map((answer) => (
                  <label
                    key={answer}
                    className="flex min-h-10 items-center gap-2"
                  >
                    <input
                      type="radio"
                      name={`answer-${index}`}
                      value={answer}
                      aria-invalid={error ? true : undefined}
                      className="size-5"
                    />
                    {answerText(answer)}
                  </label>
                ))}
              </div>
              {error && (
                <p id={errorId} className="text-sm text-destructive">
                  {error}
                </p>
              )}
            </fieldset>
            <Field
              name={`note-${index}`}
              label={`Nota del ítem ${index + 1}`}
              hint="Obligatoria si no cumple. Hasta 500 caracteres. No escriba nombres ni RUT: no se puede borrar."
              error={errors[`note-${index}`]}
            >
              {(control) => <Textarea {...control} />}
            </Field>
          </li>
        );
      })}
    </ol>
  );
}

/**
 * Inspecting an asset against the checklist of its category. It is sent once
 * under its own operation, so that sending it again after an answer that never
 * came does not record it twice; the API refuses the answers when the checklist
 * changed since it was read, and the new one is read again at once.
 */
export function InspectionForm({
  asset,
  cancel,
  recorded,
}: {
  asset: Asset;
  cancel: () => void;
  /** Called with the inspection, once it was made and what is shown was read. */
  recorded: (inspection: Inspection) => void;
}) {
  const client = useQueryClient();
  const { accountId, organization, canMaintain, canInspect, paths } =
    useOrganization();
  const checklist = useQuery({
    ...checklistQuery(organization.id, asset.categoryId),
    refetchOnMount: "always",
  });
  const form = useRef<HTMLFormElement>(null);
  // Set at once, unlike the state of the mutation: a double click sends once.
  const sending = useRef(false);
  // What was sent last, and under which operation: the same request sent again
  // is a retry, which the API records once.
  const attempt = useRef<Attempt>(undefined);
  const [wrong, setWrong] = useState<FieldErrors>({});
  const key = inspectionKey(organization.id, asset.id);
  const record = useMutation({
    mutationKey: [...key, "record"],
    mutationFn: (body: Record<string, unknown>) =>
      recordInspection(client, organization.id, { account: accountId, body }),
  });
  // Asked of every request, not only this screen's: one sent before the asset
  // was left and opened again is still under way.
  const busy = useIsMutating({ mutationKey: key }) > 0;

  // The first field at fault takes the focus, which reads its message out.
  useEffect(() => {
    form.current?.querySelector<HTMLElement>("[aria-invalid=true]")?.focus();
  }, [wrong]);

  const ready = checklist.isFetchedAfterMount && checklist.data !== undefined;
  if (!ready)
    return checklist.isError ? (
      <LoadProblem queries={[checklist]} />
    ) : (
      <p role="status">Cargando…</p>
    );
  const items = checklist.data;
  if (items === null || items === undefined)
    return (
      <div className="flex flex-col items-start gap-3">
        <Problem message="La categoría de este activo no tiene pauta de inspección, así que no se puede inspeccionar." />
        <div className="flex flex-wrap gap-4">
          {canMaintain && (
            <Link
              to={paths.checklistOf(asset.categoryId)}
              className="inline-flex min-h-10 items-center underline underline-offset-4"
            >
              Crear la pauta de la categoría
            </Link>
          )}
          <Button
            type="button"
            variant="outline"
            className="h-10"
            onClick={cancel}
          >
            Cancelar
          </Button>
        </div>
      </div>
    );

  function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sending.current || busy || !canInspect || !items) return;
    const fields = new FormData(event.currentTarget);
    const reading = readInspectionForm(
      (name) => String(fields.get(name) ?? ""),
      items,
      asset.id,
    );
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

  return (
    <form
      ref={form}
      aria-labelledby="inspection-title"
      className="flex w-full flex-col gap-4"
      noValidate
      onSubmit={submit}
    >
      <h3 id="inspection-title" className="font-medium">
        Inspeccionar
      </h3>
      <p className="text-sm">
        Responda cada ítem de la pauta. Un ítem crítico que no cumple deja la
        inspección reprobada, abre una orden correctiva y pone el activo en
        mantención. La inspección queda firmada con su cuenta y no se puede
        modificar.
      </p>
      {/* A new version of the checklist starts the answers again. */}
      <Items key={items.version} checklist={items} errors={wrong} />
      {Object.keys(wrong).length > 0 && (
        <Problem message="No se registró la inspección. Revise los campos marcados." />
      )}
      {record.error && (
        <Problem message={inspectionProblem(record.error).message} />
      )}
      {!canInspect && (
        <Problem message="Su rol ya no permite registrar inspecciones." />
      )}
      <div className="flex flex-wrap gap-2">
        {/* Stays focusable while sending, to keep the keyboard's place. */}
        <Button
          type="submit"
          className="h-10"
          disabled={busy || !canInspect}
          focusableWhenDisabled
        >
          {busy ? "Registrando…" : "Registrar inspección"}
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
