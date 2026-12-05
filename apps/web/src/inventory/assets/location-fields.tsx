import { useState } from "react";
import { NativeSelectOption } from "#components/ui/native-select";
import { Field } from "../../components/field.tsx";
import { Select } from "../../components/select.tsx";
import type { FieldErrors } from "../form.ts";
import { placeEntries, type Place } from "../places/place.ts";
import type { Asset } from "./asset.ts";

type Where = "kept" | "place" | "cart";

/**
 * Where an asset goes: in a place, or inside a cart which gives it its place,
 * or, for a return, where it was kept. Only the choice made is read (see
 * `readWhere` and `readAssetForm`), so a place left typed does not travel with
 * a cart.
 */
export function LocationFields({
  places,
  carts,
  errors,
  legend = "Ubicación",
  kept = false,
  cartsAllowed = true,
  autoFocus = false,
}: {
  places: Place[];
  /** The assets that may hold it: Material Mayor that was not given a baja. */
  carts: Asset[];
  errors: FieldErrors;
  legend?: string;
  /** Offers to leave it where it was kept, which is the choice at first. */
  kept?: boolean;
  /** Whether it may go inside a cart; a cart itself may not. */
  cartsAllowed?: boolean;
  /** Takes the focus, as the first field of a form that was just opened. */
  autoFocus?: boolean;
}) {
  const [where, setWhere] = useState<Where>(kept ? "kept" : "place");
  const choices: (readonly [Where, string])[] = [
    ...(kept ? [["kept", "Donde estaba"] as const] : []),
    ["place", "En un lugar"] as const,
    ...(cartsAllowed ? [["cart", "Dentro de un carro"] as const] : []),
  ];
  return (
    <>
      {/* A place is the only choice for what cannot be inside a cart. */}
      {choices.length > 1 && (
        <fieldset className="flex flex-col gap-1">
          <legend className="mb-1 text-sm font-medium">{legend}</legend>
          {choices.map(([kind, label]) => (
            <label key={kind} className="flex min-h-10 items-center gap-2">
              <input
                type="radio"
                name="location"
                value={kind}
                checked={where === kind}
                autoFocus={autoFocus && where === kind}
                // Without carts there is none to choose.
                disabled={kind === "cart" && !carts.length}
                onChange={() => setWhere(kind)}
                className="size-5"
              />
              {label}
            </label>
          ))}
          {!carts.length && (
            <p className="text-sm text-muted-foreground">
              Todavía no hay carros: un carro es un activo de Material Mayor que
              no está dado de baja.
            </p>
          )}
        </fieldset>
      )}
      {where === "place" && (
        <Field name="placeId" label="Lugar" error={errors.placeId}>
          {(control) => (
            <Select
              {...control}
              required
              autoFocus={autoFocus && choices.length === 1}
            >
              <NativeSelectOption value="">Elija un lugar</NativeSelectOption>
              {placeEntries(places).map(({ id, path }) => (
                <NativeSelectOption key={id} value={id}>
                  {path}
                </NativeSelectOption>
              ))}
            </Select>
          )}
        </Field>
      )}
      {where === "cart" && (
        <Field
          name="containerId"
          label="Carro"
          hint="Queda en el lugar del carro."
          error={errors.containerId}
        >
          {(control) => (
            <Select {...control} required>
              <NativeSelectOption value="">Elija un carro</NativeSelectOption>
              {carts.map(({ id, code, name }) => (
                <NativeSelectOption key={id} value={id}>
                  {code} · {name}
                </NativeSelectOption>
              ))}
            </Select>
          )}
        </Field>
      )}
    </>
  );
}
