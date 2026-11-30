import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { useParams, useSearchParams } from "react-router";
import { Input } from "#components/ui/input";
import { NativeSelectOption } from "#components/ui/native-select";
import { Field } from "../../components/field.tsx";
import { Select } from "../../components/select.tsx";
import { useOrganization } from "../../organizations/organization-layout.tsx";
import { placesQuery } from "../inventory-store.ts";
import { LoadProblem, Pending } from "../load-state.tsx";
import { PageHeading, Unavailable } from "../page.tsx";
import { RecordForm } from "../record-form.tsx";
import { parentChoices, readPlaceForm, type Place } from "./place.ts";

function PlaceEditor({
  place,
  places,
  inside,
}: {
  place?: Place;
  places: Place[];
  /** Where a new place starts. */
  inside?: string;
}) {
  const { paths } = useOrganization();
  // What the fields start with, and so what a change is measured against. The
  // choices stay too: losing the chosen one would silently select another.
  const [before] = useState(place);
  const [choices] = useState(() => parentChoices(places, place?.id));
  const parent = before ? before.parentId : inside;
  return (
    <RecordForm
      collection="places"
      id={before?.id}
      read={(typed) => readPlaceForm(typed, before)}
      after={() => paths.places}
      notice="Lugar guardado."
      cancel={paths.places}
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
          <Field name="parentId" label="Dentro de" error={errors.parentId}>
            {(control) => (
              <Select {...control} defaultValue={parent ?? ""}>
                <NativeSelectOption value="">
                  Ninguno (lugar principal)
                </NativeSelectOption>
                {choices.map(({ id, path }) => (
                  <NativeSelectOption key={id} value={id}>
                    {path}
                  </NativeSelectOption>
                ))}
              </Select>
            )}
          </Field>
        </div>
      )}
    </RecordForm>
  );
}

export function NewPlacePage() {
  const { organization } = useOrganization();
  const [search] = useSearchParams();
  const places = useQuery(placesQuery(organization.id));
  const inside = search.get("dentro")?.toLowerCase();
  return (
    <>
      <PageHeading title="Nuevo lugar" />
      {places.data ? (
        <>
          <LoadProblem queries={[places]} />
          <PlaceEditor
            places={places.data}
            inside={places.data.find(({ id }) => id === inside)?.id}
          />
        </>
      ) : (
        <Pending queries={[places]} />
      )}
    </>
  );
}

export function EditPlacePage() {
  const { placeId = "" } = useParams();
  const { organization, paths } = useOrganization();
  const places = useQuery({
    ...placesQuery(organization.id),
    refetchOnMount: "always",
  });
  const place = places.data?.find(({ id }) => id === placeId.toLowerCase());
  const ready = places.isFetchedAfterMount && places.data;
  if (ready && !place)
    return (
      <Unavailable
        title="Lugar no encontrado"
        message="No se encontró el lugar."
        to={paths.places}
        back="Volver a Lugares"
      />
    );
  return (
    <>
      <PageHeading title="Editar lugar" />
      {ready ? (
        <>
          <LoadProblem queries={[places]} />
          <PlaceEditor place={place} places={ready} />
        </>
      ) : (
        <Pending queries={[places]} />
      )}
    </>
  );
}
