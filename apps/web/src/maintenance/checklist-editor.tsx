import { useQuery } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { useParams } from "react-router";
import { Button } from "#components/ui/button";
import { Input } from "#components/ui/input";
import { Field } from "../components/field.tsx";
import { Problem } from "../components/problem.tsx";
import { categoriesQuery } from "../inventory/inventory-store.ts";
import { isNotFound } from "../inventory/messages.ts";
import { LoadProblem, Pending } from "../inventory/load-state.tsx";
import { formatMoment } from "../inventory/movements/movement.ts";
import { PageHeading, Unavailable } from "../inventory/page.tsx";
import { RecordForm, type Destination } from "../inventory/record-form.tsx";
import { useOrganization } from "../organizations/organization-layout.tsx";
import { MAX_ITEMS, readChecklistForm, type Checklist } from "./checklist.ts";
import { checklistQuery, saveChecklist } from "./maintenance-store.ts";
import { checklistProblem } from "./messages.ts";

/** An item being typed. The key is its own, so that moving it keeps its field. */
interface Draft {
  key: number;
  text: string;
  critical: boolean;
}

const destination = (allowed: boolean, categoryId: string): Destination => ({
  save: (client, organizationId, { account, body }) =>
    saveChecklist(client, organizationId, { account, id: categoryId, body }),
  problem: (error) => checklistProblem(error),
  allowed,
  forbidden: "Su rol ya no permite hacer cambios en las mantenciones.",
});

/**
 * The items of a checklist, in the order they are reviewed, to add, move,
 * remove and mark as critical. The checklist is replaced as a whole.
 */
function ChecklistEditor({
  categoryId,
  checklist,
}: {
  categoryId: string;
  checklist: Checklist | null;
}) {
  const { paths, canMaintain } = useOrganization();
  const next = useRef(0);
  const draft = (text = "", critical = false): Draft => ({
    key: next.current++,
    text,
    critical,
  });
  // What the fields start with: the checklist, or one empty item.
  const [items, setItems] = useState<Draft[]>(() =>
    checklist
      ? checklist.items.map((item) => draft(item.text, item.critical))
      : [draft()],
  );
  const adding = useRef<HTMLButtonElement>(null);
  const change = (key: number, changes: Partial<Draft>) =>
    setItems((all) =>
      all.map((item) => (item.key === key ? { ...item, ...changes } : item)),
    );
  const move = (from: number, to: number) =>
    setItems((all) => {
      const moved = [...all];
      moved.splice(to, 0, ...moved.splice(from, 1));
      return moved;
    });
  const remove = (key: number) => {
    setItems((all) => all.filter((item) => item.key !== key));
    // The item that had the focus is gone: it goes to the way to add another.
    adding.current?.focus();
  };

  return (
    <RecordForm
      destination={destination(canMaintain, categoryId)}
      id={categoryId}
      read={() => readChecklistForm(items)}
      after={() => paths.checklists}
      notice="Pauta guardada."
      cancel={paths.checklists}
    >
      {(errors) => (
        <div className="flex flex-col gap-4">
          {errors.items && <Problem message={errors.items} />}
          <ol className="flex flex-col gap-4">
            {items.map((item, index) => {
              const number = index + 1;
              const hint = `item-${item.key}`;
              return (
                <li
                  key={item.key}
                  className="flex flex-col gap-2 rounded-lg border p-3"
                >
                  <Field
                    name={`text-${index}`}
                    id={`text-${item.key}`}
                    label={`Ítem ${number}`}
                    error={errors[`text-${index}`]}
                  >
                    {(control) => (
                      <Input
                        {...control}
                        value={item.text}
                        onChange={(event) =>
                          change(item.key, { text: event.target.value })
                        }
                        autoComplete="off"
                        className="h-10"
                      />
                    )}
                  </Field>
                  <label className="flex min-h-10 items-center gap-2">
                    <input
                      type="checkbox"
                      checked={item.critical}
                      onChange={(event) =>
                        change(item.key, { critical: event.target.checked })
                      }
                      aria-describedby={hint}
                      className="size-5"
                    />
                    Ítem crítico<span className="sr-only"> {number}</span>
                  </label>
                  <p id={hint} className="text-sm text-muted-foreground">
                    Si no se cumple, la inspección queda reprobada.
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      className="h-10"
                      disabled={index === 0}
                      focusableWhenDisabled
                      onClick={() => move(index, index - 1)}
                    >
                      Subir<span className="sr-only"> el ítem {number}</span>
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      className="h-10"
                      disabled={index === items.length - 1}
                      focusableWhenDisabled
                      onClick={() => move(index, index + 1)}
                    >
                      Bajar<span className="sr-only"> el ítem {number}</span>
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      className="h-10"
                      onClick={() => remove(item.key)}
                    >
                      Quitar<span className="sr-only"> el ítem {number}</span>
                    </Button>
                  </div>
                </li>
              );
            })}
          </ol>
          <Button
            ref={adding}
            type="button"
            variant="outline"
            className="h-10 self-start"
            disabled={items.length >= MAX_ITEMS}
            focusableWhenDisabled
            onClick={() => setItems((all) => [...all, draft()])}
          >
            Agregar ítem
          </Button>
        </div>
      )}
    </RecordForm>
  );
}

/** The checklist of a category, to read and to replace. */
export function ChecklistPage() {
  const { categoryId = "" } = useParams();
  const { organization, paths } = useOrganization();
  const categories = useQuery(categoriesQuery(organization.id));
  const checklist = useQuery({
    ...checklistQuery(organization.id, categoryId),
    refetchOnMount: "always",
  });
  const category = categories.data?.find(({ id }) => id === categoryId);
  if (isNotFound(checklist.error) || (categories.data && !category))
    return (
      <Unavailable
        title="Categoría no encontrada"
        message="No se encontró la categoría."
        to={paths.checklists}
        back="Volver a Pautas"
      />
    );
  const queries = [checklist, categories];
  const ready =
    checklist.isFetchedAfterMount &&
    checklist.data !== undefined &&
    category !== undefined;
  return (
    <>
      <PageHeading title={category ? `Pauta de ${category.name}` : "Pauta"} />
      {ready ? (
        <>
          <LoadProblem queries={queries} />
          <p className="text-sm text-muted-foreground">
            {checklist.data
              ? `Versión ${checklist.data.version}, guardada el ${formatMoment(checklist.data.updatedAt)}. `
              : "Esta categoría todavía no tiene pauta. "}
            Cambiarla no modifica las inspecciones ya hechas: cada una guarda su
            propia copia de los ítems.
          </p>
          <ChecklistEditor categoryId={categoryId} checklist={checklist.data} />
        </>
      ) : (
        <Pending queries={queries} />
      )}
    </>
  );
}
