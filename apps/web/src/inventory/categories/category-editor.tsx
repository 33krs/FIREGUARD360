import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { useParams } from "react-router";
import { Input } from "#components/ui/input";
import { NativeSelectOption } from "#components/ui/native-select";
import { Field } from "../../components/field.tsx";
import { Select } from "../../components/select.tsx";
import { useOrganization } from "../../organizations/organization-layout.tsx";
import { categoriesQuery } from "../inventory-store.ts";
import { LoadProblem, Pending } from "../load-state.tsx";
import { PageHeading, Unavailable } from "../page.tsx";
import { RecordForm } from "../record-form.tsx";
import { ASSET_GROUPS, readCategoryForm, type Category } from "./category.ts";

function CategoryEditor({ category }: { category?: Category }) {
  const { paths } = useOrganization();
  // What the fields start with, and so what a change is measured against.
  const [before] = useState(category);
  return (
    <RecordForm
      collection="categories"
      id={before?.id}
      read={(typed) => readCategoryForm(typed, before)}
      after={() => paths.categories}
      notice="Categoría guardada."
      cancel={paths.categories}
    >
      {(errors) => (
        <div className="flex flex-col gap-4">
          <Field name="group" label="Grupo" error={errors.group}>
            {(control) => (
              <Select {...control} defaultValue={before?.group ?? ""} required>
                <NativeSelectOption value="">Elija un grupo</NativeSelectOption>
                {Object.entries(ASSET_GROUPS).map(([group, label]) => (
                  <NativeSelectOption key={group} value={group}>
                    {label}
                  </NativeSelectOption>
                ))}
              </Select>
            )}
          </Field>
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
        </div>
      )}
    </RecordForm>
  );
}

export function NewCategoryPage() {
  return (
    <>
      <PageHeading title="Nueva categoría" />
      <CategoryEditor />
    </>
  );
}

export function EditCategoryPage() {
  const { categoryId = "" } = useParams();
  const { organization, paths } = useOrganization();
  const categories = useQuery({
    ...categoriesQuery(organization.id),
    refetchOnMount: "always",
  });
  const category = categories.data?.find(
    ({ id }) => id === categoryId.toLowerCase(),
  );
  const ready = categories.isFetchedAfterMount && categories.data;
  if (ready && !category)
    return (
      <Unavailable
        title="Categoría no encontrada"
        message="No se encontró la categoría."
        to={paths.categories}
        back="Volver a Categorías"
      />
    );
  return (
    <>
      <PageHeading title="Editar categoría" />
      {ready ? (
        <>
          <LoadProblem queries={[categories]} />
          <CategoryEditor category={category} />
        </>
      ) : (
        <Pending queries={[categories]} />
      )}
    </>
  );
}
