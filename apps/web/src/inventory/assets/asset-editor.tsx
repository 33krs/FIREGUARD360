import { useState } from "react";
import { Input } from "#components/ui/input";
import {
  NativeSelectOptGroup,
  NativeSelectOption,
} from "#components/ui/native-select";
import { Field } from "../../components/field.tsx";
import { Select } from "../../components/select.tsx";
import { useOrganization } from "../../organizations/organization-layout.tsx";
import { categoriesByGroup, type Category } from "../categories/category.ts";
import type { Place } from "../places/place.ts";
import { RecordForm } from "../record-form.tsx";
import {
  ASSET_STATES,
  EDITABLE_STATES,
  readAsset,
  type Asset,
} from "./asset.ts";
import { readAssetForm } from "./asset-form.ts";
import { LocationFields } from "./location-fields.tsx";

/** The fields that hold free text or a number, in the order shown. */
const OPTIONAL_FIELDS = [
  { name: "brand", label: "Marca" },
  { name: "model", label: "Modelo" },
  { name: "serialNumber", label: "Número de serie" },
  { name: "acquisitionDate", label: "Fecha de adquisición", type: "date" },
  {
    name: "cost",
    label: "Costo (CLP)",
    numeric: true,
    hint: "Pesos enteros, sin decimales.",
  },
  { name: "usefulLifeMonths", label: "Vida útil (meses)", numeric: true },
  {
    name: "residualValue",
    label: "Valor residual (CLP)",
    numeric: true,
    hint: "En blanco es 0. No puede superar el costo.",
  },
  { name: "expiryDate", label: "Fecha de vencimiento", type: "date" },
] as const;

/** What a field of the asset being edited shows; a residual of 0 is empty. */
function shown(asset: Asset | undefined, field: keyof Asset) {
  const value = asset?.[field];
  return field === "residualValue" && value === 0 ? "" : (value ?? "");
}

/** The form of a new asset, or of one being edited. */
export function AssetEditor({
  asset,
  categories,
  places,
  carts,
}: {
  asset?: Asset;
  categories: Category[];
  /** To place a new asset; one being edited is moved by a transfer instead. */
  places?: Place[];
  /** The assets that may hold it: Material Mayor that was not given a baja. */
  carts?: Asset[];
}) {
  const { paths } = useOrganization();
  // What the fields start with, and so what a change is measured against.
  const [before] = useState(asset);
  return (
    <RecordForm
      collection="assets"
      id={before?.id}
      read={(typed, form) => {
        // A date typed only in part reads as empty; the browser knows better.
        const incomplete = Array.from(form.querySelectorAll("input"))
          .filter((input) => input.validity.badInput)
          .map((input) => input.name);
        return readAssetForm(typed, new Set(incomplete), before);
      }}
      after={(saved) => {
        const id = before?.id ?? readAsset(saved)?.id;
        return id ? paths.asset(id) : paths.assets;
      }}
      notice="Activo guardado."
      cancel={before ? paths.asset(before.id) : paths.assets}
    >
      {(errors) => (
        <>
          <fieldset className="flex flex-col gap-4">
            <legend className="mb-3 font-medium">Identificación</legend>
            <Field
              name="code"
              label="Código"
              hint="Letras, números y - _ . /, sin espacios."
              error={errors.code}
            >
              {(control) => (
                <Input
                  {...control}
                  defaultValue={shown(before, "code")}
                  required
                  autoCapitalize="characters"
                  autoComplete="off"
                  spellCheck={false}
                  className="h-10"
                />
              )}
            </Field>
            <Field name="name" label="Nombre" error={errors.name}>
              {(control) => (
                <Input
                  {...control}
                  defaultValue={shown(before, "name")}
                  required
                  autoComplete="off"
                  className="h-10"
                />
              )}
            </Field>
            <Field
              name="categoryId"
              label="Categoría"
              error={errors.categoryId}
            >
              {(control) => (
                <Select
                  {...control}
                  defaultValue={shown(before, "categoryId")}
                  required
                >
                  <NativeSelectOption value="">
                    Elija una categoría
                  </NativeSelectOption>
                  {categoriesByGroup(categories).map((group) => (
                    <NativeSelectOptGroup key={group.group} label={group.label}>
                      {group.categories.map(({ id, name }) => (
                        <NativeSelectOption key={id} value={id}>
                          {name}
                        </NativeSelectOption>
                      ))}
                    </NativeSelectOptGroup>
                  ))}
                </Select>
              )}
            </Field>
            {before ? (
              // Where it is changes with a transfer, which is recorded.
              <p className="text-sm text-muted-foreground">
                Para cambiarlo de lugar, use Trasladar en la ficha del activo.
              </p>
            ) : (
              <LocationFields
                places={places ?? []}
                carts={carts ?? []}
                errors={errors}
              />
            )}
            {before ? null : (
              // Afterwards its orders move it in and out of maintenance.
              <Field name="state" label="Estado" error={errors.state}>
                {(control) => (
                  <Select {...control} defaultValue="OPERATIVO" required>
                    {EDITABLE_STATES.map((state) => (
                      <NativeSelectOption key={state} value={state}>
                        {ASSET_STATES[state]}
                      </NativeSelectOption>
                    ))}
                  </Select>
                )}
              </Field>
            )}
          </fieldset>
          <fieldset className="grid gap-4 sm:grid-cols-2">
            <legend className="mb-3 font-medium">Datos opcionales</legend>
            {OPTIONAL_FIELDS.map((field) => (
              <Field
                key={field.name}
                name={field.name}
                label={field.label}
                hint={"hint" in field ? field.hint : undefined}
                error={errors[field.name]}
              >
                {(control) => (
                  <Input
                    {...control}
                    defaultValue={shown(before, field.name)}
                    type={"type" in field ? field.type : "text"}
                    // Text, not a number input, which reads "1.000" as one.
                    inputMode={"numeric" in field ? "numeric" : undefined}
                    {...("type" in field && {
                      min: "1000-01-01",
                      max: "9999-12-31",
                    })}
                    autoComplete="off"
                    className="h-10"
                  />
                )}
              </Field>
            ))}
          </fieldset>
        </>
      )}
    </RecordForm>
  );
}
