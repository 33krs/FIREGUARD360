import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { useParams, useSearchParams } from "react-router";
import { Input } from "#components/ui/input";
import {
  NativeSelectOptGroup,
  NativeSelectOption,
} from "#components/ui/native-select";
import { Field } from "../components/field.tsx";
import { Problem } from "../components/problem.tsx";
import { Select } from "../components/select.tsx";
import type { Asset } from "../inventory/assets/asset.ts";
import {
  categoriesByGroup,
  type Category,
} from "../inventory/categories/category.ts";
import { UUID } from "../inventory/identifier.ts";
import { assetQuery, categoriesQuery } from "../inventory/inventory-store.ts";
import { isNotFound } from "../inventory/messages.ts";
import { LoadProblem, Pending } from "../inventory/load-state.tsx";
import { PageHeading, Unavailable } from "../inventory/page.tsx";
import { RecordForm, type Destination } from "../inventory/record-form.tsx";
import { useOrganization } from "../organizations/organization-layout.tsx";
import { planProblem } from "./messages.ts";
import { planQuery, savePlan } from "./maintenance-store.ts";
import { readPlanForm, type Plan } from "./plan.ts";

const destination = (allowed: boolean): Destination => ({
  save: savePlan,
  problem: planProblem,
  allowed,
  forbidden: "Su rol ya no permite hacer cambios en las mantenciones.",
});

/** What a plan covers, said where it cannot be chosen. */
function Covers({ text }: { text: string }) {
  return (
    <div className="flex flex-col gap-1">
      <span className="text-sm text-muted-foreground">Cubre</span>
      <span className="wrap-anywhere">{text}</span>
    </div>
  );
}

/**
 * The form of a new plan, or of one being edited. A new plan covers the
 * category chosen, or the asset it was asked for; what a plan covers is never
 * changed.
 */
function PlanEditor({
  plan,
  asset,
  categories,
  covers,
}: {
  plan?: Plan;
  /** The asset a new plan is for, when it is for one. */
  asset?: Asset;
  categories: Category[];
  /** What a plan being edited covers, in words. */
  covers?: string;
}) {
  const { paths, canMaintain } = useOrganization();
  // What the fields start with, and so what a change is measured against.
  const [before] = useState(plan);
  const inDays = before?.intervalDays != null;
  return (
    <RecordForm
      destination={destination(canMaintain)}
      id={before?.id}
      read={(typed, form) => {
        // A date typed only in part reads as empty; the browser knows better.
        const incomplete = Array.from(form.querySelectorAll("input"))
          .filter((input) => input.validity.badInput)
          .map((input) => input.name);
        return readPlanForm(typed, new Set(incomplete), before, asset?.id);
      }}
      after={() => paths.plans}
      notice="Plan guardado."
      cancel={paths.plans}
    >
      {(errors) => (
        <div className="flex flex-col gap-4">
          <Field name="name" label="Nombre" error={errors.name}>
            {(control) => (
              <Input
                {...control}
                defaultValue={before?.name}
                required
                autoComplete="off"
                className="h-10"
              />
            )}
          </Field>
          {before ? (
            <Covers text={covers ?? "…"} />
          ) : asset ? (
            <Covers text={`${asset.code} — ${asset.name}`} />
          ) : (
            <Field
              name="categoryId"
              label="Categoría"
              hint="El plan cubre los activos de esta categoría, los de hoy y los que lleguen."
              error={errors.categoryId}
            >
              {(control) => (
                <Select {...control} defaultValue="" required>
                  <NativeSelectOption value="">
                    Elija una categoría
                  </NativeSelectOption>
                  {categoriesByGroup(categories)
                    .filter(({ categories }) => categories.length > 0)
                    .map(({ group, label, categories }) => (
                      <NativeSelectOptGroup key={group} label={label}>
                        {categories.map(({ id, name }) => (
                          <NativeSelectOption key={id} value={id}>
                            {name}
                          </NativeSelectOption>
                        ))}
                      </NativeSelectOptGroup>
                    ))}
                </Select>
              )}
            </Field>
          )}
          <div className="flex flex-wrap items-start gap-4">
            <Field
              name="every"
              label="Se repite cada"
              hint="Un número entero."
              error={errors.every}
            >
              {(control) => (
                <Input
                  {...control}
                  type="number"
                  inputMode="numeric"
                  min={1}
                  step={1}
                  defaultValue={
                    before
                      ? (before.intervalMonths ?? before.intervalDays ?? "")
                      : ""
                  }
                  required
                  className="h-10 w-32"
                />
              )}
            </Field>
            <Field name="unit" label="En" error={errors.unit}>
              {(control) => (
                <Select
                  {...control}
                  defaultValue={inDays ? "days" : "months"}
                  required
                >
                  <NativeSelectOption value="months">Meses</NativeSelectOption>
                  <NativeSelectOption value="days">Días</NativeSelectOption>
                </Select>
              )}
            </Field>
          </div>
          <Field
            name="firstDate"
            label="Primera fecha"
            hint="El día en que vence para un activo al que nunca se le hizo. Puede ser una fecha pasada: así se carga lo ya hecho."
            error={errors.firstDate}
          >
            {(control) => (
              <Input
                {...control}
                type="date"
                defaultValue={before?.firstDate}
                required
                className="h-10 w-fit"
              />
            )}
          </Field>
          {before && (
            <div className="flex flex-col gap-1">
              <label className="flex min-h-10 items-center gap-2">
                <input
                  type="checkbox"
                  name="active"
                  value="yes"
                  defaultChecked={before.active}
                  aria-describedby="active-hint"
                  className="size-5"
                />
                Plan activo
              </label>
              <p id="active-hint" className="text-sm text-muted-foreground">
                Un plan archivado deja de vencer y no recibe órdenes. Se puede
                volver a activar.
              </p>
            </div>
          )}
        </div>
      )}
    </RecordForm>
  );
}

export function NewPlanPage() {
  const { organization, paths } = useOrganization();
  const [params] = useSearchParams();
  // A plan of one asset comes from its page, which names it in the address.
  const requested = (params.get("activo") ?? "").toLowerCase();
  const forAsset = UUID.test(requested);
  const categories = useQuery({
    ...categoriesQuery(organization.id),
    refetchOnMount: "always",
  });
  const asset = useQuery({
    ...assetQuery(organization.id, requested),
    enabled: forAsset,
    refetchOnMount: "always",
  });
  const queries = forAsset ? [categories, asset] : [categories];
  const ready =
    categories.isFetchedAfterMount &&
    categories.data !== undefined &&
    (!forAsset || (asset.isFetchedAfterMount && asset.data !== undefined));
  if (params.has("activo") && !forAsset)
    return (
      <Unavailable
        title="Activo no encontrado"
        message="No se encontró el activo."
        to={paths.plans}
        back="Volver a Planes"
      />
    );
  if (forAsset && isNotFound(asset.error))
    return (
      <Unavailable
        title="Activo no encontrado"
        message="No se encontró el activo."
        to={paths.plans}
        back="Volver a Planes"
      />
    );
  return (
    <>
      <PageHeading title="Nuevo plan" />
      {ready ? (
        <>
          <LoadProblem queries={queries} />
          {asset.data?.state === "DE_BAJA" ? (
            <Problem message="Este activo está dado de baja y ya no tiene mantención." />
          ) : (
            <PlanEditor
              asset={forAsset ? asset.data : undefined}
              categories={categories.data ?? []}
            />
          )}
        </>
      ) : (
        <Pending queries={queries} />
      )}
    </>
  );
}

export function EditPlanPage() {
  const { planId = "" } = useParams();
  const { organization, paths } = useOrganization();
  const plan = useQuery({
    ...planQuery(organization.id, planId),
    refetchOnMount: "always",
  });
  const categories = useQuery(categoriesQuery(organization.id));
  const asset = useQuery({
    ...assetQuery(organization.id, plan.data?.assetId ?? ""),
    enabled: !!plan.data?.assetId,
  });
  if (isNotFound(plan.error))
    return (
      <Unavailable
        title="Plan no encontrado"
        message="No se encontró el plan."
        to={paths.plans}
        back="Volver a Planes"
      />
    );
  const queries = [plan, categories];
  const ready =
    plan.isFetchedAfterMount && plan.data !== undefined && categories.data;
  const covers = plan.data?.categoryId
    ? `Categoría: ${categories.data?.find(({ id }) => id === plan.data?.categoryId)?.name ?? "desconocida"}`
    : asset.data
      ? `Activo: ${asset.data.code} — ${asset.data.name}`
      : "Un activo";
  return (
    <>
      <PageHeading title="Editar plan" />
      {ready ? (
        <>
          <LoadProblem
            queries={[...queries, ...(plan.data?.assetId ? [asset] : [])]}
          />
          <PlanEditor
            plan={plan.data}
            categories={categories.data ?? []}
            covers={covers}
          />
        </>
      ) : (
        <Pending queries={queries} />
      )}
    </>
  );
}
