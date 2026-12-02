// The search and the filters of the list. What they ask for is in the address, so
// that a list can be shared, kept and gone back to; this form only proposes the
// next address.
import { useRef, useState, type SubmitEvent } from "react";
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
  searchProblem,
  type AssetFilters,
  type StateFilter,
} from "./asset-list.ts";

const GONE = "Ya no existe";

export function AssetFilterForm({
  filters,
  problem,
  categories,
  places,
  clear,
  onSearch,
}: {
  /** What the address asks for now. */
  filters: AssetFilters;
  /** What is wrong with the search of the address. */
  problem?: string;
  categories: Category[];
  places: Place[];
  /** The list without filters. */
  clear: string;
  onSearch: (filters: AssetFilters) => void;
}) {
  const search = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState(filters);
  const [wrong, setWrong] = useState<string>();
  // Going back, forward or to another list puts what it asked for in the fields.
  const address = addressOf(filters).toString();
  const [shown, setShown] = useState(address);
  if (shown !== address) {
    setShown(address);
    setDraft(filters);
    setWrong(undefined);
  }

  function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const found = searchProblem(draft.search);
    setWrong(found);
    if (found) search.current?.focus();
    else onSearch(draft);
  }

  const change = (field: Partial<AssetFilters>) =>
    setDraft((typed) => ({ ...typed, ...field }));

  return (
    <form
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
        error={wrong ?? problem}
      >
        {(control) => (
          <Input
            {...control}
            ref={search}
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
