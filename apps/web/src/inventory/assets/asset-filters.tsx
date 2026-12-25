// The search and the filters of the list. What they ask for is in the address, so
// that a list can be shared, kept and gone back to; this form only proposes the
// next address.
import { useEffect, useRef, useState, type SubmitEvent } from "react";
import { Button } from "#components/ui/button";
import { Input } from "#components/ui/input";
import {
  NativeSelectOptGroup,
  NativeSelectOption,
} from "#components/ui/native-select";
import { Field } from "../../components/field.tsx";
import { LinkButton } from "../../components/link-button.tsx";
import { Select } from "../../components/select.tsx";
import { categoriesByGroup, type Category } from "../categories/category.ts";
import { placeEntries, type Place } from "../places/place.ts";
import { ASSET_STATES } from "./asset.ts";
import {
  addressOf,
  hasFilters,
  filterProblems,
  type AssetFilters,
  type DayName,
  type FilterProblems,
  type StateFilter,
} from "./asset-list.ts";

const GONE = "Ya no existe";
const INCOMPLETE = "Escriba una fecha completa.";

/** The two ends of each range; a range that is wrong is said at its start. */
const DAY_FIELDS: {
  name: DayName;
  label: string;
  field: "acquiredFrom" | "acquiredTo" | "expiresFrom" | "expiresTo";
  problem?: "acquired" | "expires";
}[] = [
  {
    name: "adquirido-desde",
    label: "Adquirido desde",
    field: "acquiredFrom",
    problem: "acquired",
  },
  { name: "adquirido-hasta", label: "Adquirido hasta", field: "acquiredTo" },
  {
    name: "vence-desde",
    label: "Vence desde",
    field: "expiresFrom",
    problem: "expires",
  },
  { name: "vence-hasta", label: "Vence hasta", field: "expiresTo" },
];

export function AssetFilterForm({
  filters,
  problems,
  categories,
  places,
  clear,
  onSearch,
}: {
  /** What the address asks for now. */
  filters: AssetFilters;
  /** What is wrong with what the address asks for. */
  problems: FilterProblems;
  categories: Category[];
  places: Place[];
  /** The list without filters. */
  clear: string;
  onSearch: (filters: AssetFilters) => void;
}) {
  const form = useRef<HTMLFormElement>(null);
  const [draft, setDraft] = useState(filters);
  const [wrong, setWrong] = useState<FilterProblems>();
  const [incomplete, setIncomplete] = useState<ReadonlySet<string>>(new Set());
  // Going back, forward or to another list puts what it asked for in the fields.
  const address = addressOf(filters).toString();
  const [shown, setShown] = useState(address);
  if (shown !== address) {
    setShown(address);
    setDraft(filters);
    setWrong(undefined);
    setIncomplete(new Set());
  }

  // The first field at fault takes the focus, which reads its message out.
  useEffect(() => {
    if (wrong)
      form.current?.querySelector<HTMLElement>("[aria-invalid=true]")?.focus();
  }, [wrong]);

  function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    // A date typed only in part reads as empty; the browser knows better.
    const partial = Array.from(event.currentTarget.querySelectorAll("input"))
      .filter((input) => input.validity.badInput)
      .map((input) => input.name);
    const found = filterProblems(draft);
    const fine = !partial.length && !Object.keys(found).length;
    setIncomplete(new Set(partial));
    setWrong(fine ? undefined : found);
    if (fine) onSearch(draft);
  }

  const change = (field: Partial<AssetFilters>) =>
    setDraft((typed) => ({ ...typed, ...field }));

  const said = wrong ?? problems;

  return (
    <form
      ref={form}
      role="search"
      aria-label="Buscar activos"
      className="flex flex-col gap-4"
      noValidate
      onSubmit={submit}
    >
      <Field
        name="buscar"
        label="Buscar"
        hint="Por código, nombre o número de serie. Se ignoran mayúsculas y tildes."
        error={said.search}
      >
        {(control) => (
          <Input
            {...control}
            type="search"
            value={draft.search}
            onChange={(event) => change({ search: event.target.value })}
            autoComplete="off"
            className="h-10"
          />
        )}
      </Field>
      <div className="grid gap-4 sm:grid-cols-3">
        <Field name="categoria" label="Categoría">
          {(control) => (
            <Select
              {...control}
              value={draft.categoryId}
              onChange={(event) => change({ categoryId: event.target.value })}
            >
              <NativeSelectOption value="">
                Todas las categorías
              </NativeSelectOption>
              {filters.categoryId &&
                !categories.some(({ id }) => id === filters.categoryId) && (
                  <NativeSelectOption value={filters.categoryId}>
                    {GONE}
                  </NativeSelectOption>
                )}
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
        <Field name="lugar" label="Lugar">
          {(control) => (
            <Select
              {...control}
              value={draft.placeId}
              onChange={(event) => change({ placeId: event.target.value })}
            >
              <NativeSelectOption value="">
                Todos los lugares
              </NativeSelectOption>
              {filters.placeId &&
                !places.some(({ id }) => id === filters.placeId) && (
                  <NativeSelectOption value={filters.placeId}>
                    {GONE}
                  </NativeSelectOption>
                )}
              {placeEntries(places).map(({ id, path }) => (
                <NativeSelectOption key={id} value={id}>
                  {path}
                </NativeSelectOption>
              ))}
            </Select>
          )}
        </Field>
        <Field name="estado" label="Estado">
          {(control) => (
            <Select
              {...control}
              value={draft.state}
              onChange={(event) =>
                change({ state: event.target.value as StateFilter | "" })
              }
            >
              <NativeSelectOption value="">
                Todos menos los dados de baja
              </NativeSelectOption>
              {Object.entries(ASSET_STATES).map(([state, label]) => (
                <NativeSelectOption key={state} value={state}>
                  {label}
                </NativeSelectOption>
              ))}
            </Select>
          )}
        </Field>
      </div>
      <div className="grid grid-cols-2 items-start gap-4 lg:grid-cols-4">
        {DAY_FIELDS.map(({ name, label, field, problem }) => (
          <Field
            key={name}
            name={name}
            label={label}
            error={incomplete.has(name) ? INCOMPLETE : problem && said[problem]}
          >
            {(control) => (
              <Input
                {...control}
                type="date"
                min="1000-01-01"
                max="9999-12-31"
                value={draft[field]}
                onChange={(event) => change({ [field]: event.target.value })}
                className="h-10"
              />
            )}
          </Field>
        ))}
      </div>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" className="h-10">
          Buscar
        </Button>
        {hasFilters(filters) && (
          <LinkButton to={clear} variant="outline">
            Quitar filtros
          </LinkButton>
        )}
      </div>
    </form>
  );
}
