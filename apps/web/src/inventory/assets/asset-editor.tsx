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
import { placeEntries, type Place } from "../places/place.ts";
import { RecordForm } from "../record-form.tsx";
import {
  ASSET_STATES,
  EDITABLE_STATES,
  readAsset,
  type Asset,
} from "./asset.ts";
import { readAssetForm } from "./asset-form.ts";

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
  places: Place[];
  /** The assets that may hold it: Material Mayor that was not given a baja. */
  carts: Asset[];
}) {
  const { paths } = useOrganization();
  // What the fields start with, and so what a change is measured against.
  const [before] = useState(asset);
  // In a place of its own or inside a cart, which gives it its place.
  const [where, setWhere] = useState<"place" | "cart">(
    before?.containerId ? "cart" : "place",
  );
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
            <fieldset className="flex flex-col gap-1">
              <legend className="mb-1 text-sm font-medium">Ubicación</legend>
              {(
                [
                  ["place", "En un lugar"],
                  ["cart", "Dentro de un carro"],
                ] as const
              ).map(([kind, label]) => (
                <label key={kind} className="flex min-h-10 items-center gap-2">
                  <input
                    type="radio"
                    name="location"
                    value={kind}
                    checked={where === kind}
                    // Without carts there is none to choose, unless it is in one.
                    disabled={
                      kind === "cart" && !carts.length && where !== kind
                    }
                    onChange={() => setWhere(kind)}
                    className="size-5"
                  />
                  {label}
                </label>
              ))}
              {!carts.length && (
                <p className="text-sm text-muted-foreground">
                  Todavía no hay carros: un carro es un activo de Material Mayor
                  que no está dado de baja.
                </p>
              )}
            </fieldset>
            {where === "place" ? (
              <Field name="placeId" label="Lugar" error={errors.placeId}>
                {(control) => (
                  <Select
                    {...control}
                    defaultValue={shown(before, "placeId")}
                    required
                  >
                    <NativeSelectOption value="">
                      Elija un lugar
                    </NativeSelectOption>
                    {placeEntries(places).map(({ id, path }) => (
                      <NativeSelectOption key={id} value={id}>
                        {path}
                      </NativeSelectOption>
                    ))}
                  </Select>
                )}
              </Field>
            ) : (
              <Field
                name="containerId"
                label="Carro"
                hint="Queda en el lugar del carro."
                error={errors.containerId}
              >
                {(control) => (
                  <Select
                    {...control}
                    defaultValue={shown(before, "containerId")}
                    required
                  >
                    <NativeSelectOption value="">
                      Elija un carro
                    </NativeSelectOption>
                    {carts.map(({ id, code, name }) => (
                      <NativeSelectOption key={id} value={id}>
                        {code} · {name}
                      </NativeSelectOption>
                    ))}
                  </Select>
                )}
              </Field>
            )}
            <Field name="state" label="Estado" error={errors.state}>
              {(control) => (
                <Select
                  {...control}
                  defaultValue={before?.state ?? "OPERATIVO"}
                  required
                >
                  {EDITABLE_STATES.map((state) => (
                    <NativeSelectOption key={state} value={state}>
                      {ASSET_STATES[state]}
                    </NativeSelectOption>
                  ))}
                </Select>
              )}
            </Field>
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
