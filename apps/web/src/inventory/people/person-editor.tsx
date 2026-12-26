import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { useParams } from "react-router";
import { Input } from "#components/ui/input";
import { NativeSelectOption } from "#components/ui/native-select";
import { Field } from "../../components/field.tsx";
import { Select } from "../../components/select.tsx";
import { useOrganization } from "../../organizations/organization-layout.tsx";
import { canLinkMembers } from "../../organizations/organizations.ts";
import { membersQuery, peopleQuery } from "../inventory-store.ts";
import { LoadProblem, Pending } from "../load-state.tsx";
import { PageHeading, Unavailable } from "../page.tsx";
import { RecordForm } from "../record-form.tsx";
import { memberLabel, type Member } from "./member.ts";
import { readPersonForm, rutLabel, type Person } from "./person.ts";

/** Said of a member the person is linked to who is not one any longer. */
const GONE = "Cuenta que ya no es miembro";

interface EditorProps {
  /** The person to change; left out to register one. */
  person?: Person;
  /** Everyone registered, to tell which members are linked already. */
  people: Person[];
  /** Offered only to who may read them; left out for the rest. */
  members?: Member[];
}

function PersonEditor({ person, people, members }: EditorProps) {
  const { paths } = useOrganization();
  // What the fields start with, and so what a change is measured against.
  const [before] = useState(person);
  const taken = new Set(
    people
      .filter(({ id, userId }) => userId && id !== before?.id)
      .map(({ userId }) => userId),
  );
  const linked = before?.userId ?? "";
  return (
    <RecordForm
      collection="people"
      id={before?.id}
      read={(typed) => readPersonForm(typed, before, members !== undefined)}
      after={() => paths.people}
      notice="Persona guardada."
      cancel={paths.people}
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
          <Field
            name="rut"
            label="RUT"
            hint="Con guion y dígito verificador, por ejemplo 12.345.678-5."
            error={errors.rut}
          >
            {(control) => (
              <Input
                {...control}
                defaultValue={before && rutLabel(before.rut)}
                required
                autoComplete="off"
                className="h-10"
              />
            )}
          </Field>
          {members && (
            <Field
              name="userId"
              label="Cuenta vinculada"
              hint="La cuenta de un miembro de la organización. Cada cuenta se vincula a una sola persona."
              error={errors.userId}
            >
              {(control) => (
                <Select {...control} defaultValue={linked}>
                  <NativeSelectOption value="">Sin vincular</NativeSelectOption>
                  {linked && !members.some(({ id }) => id === linked) && (
                    <NativeSelectOption value={linked}>
                      {GONE}
                    </NativeSelectOption>
                  )}
                  {members.map((member) => (
                    <NativeSelectOption
                      key={member.id}
                      value={member.id}
                      disabled={taken.has(member.id)}
                    >
                      {memberLabel(member)}
                      {taken.has(member.id) ? " — ya vinculada" : ""}
                    </NativeSelectOption>
                  ))}
                </Select>
              )}
            </Field>
          )}
          {before && (
            <div className="flex flex-col gap-1">
              <label className="flex min-h-10 items-center gap-2">
                <input
                  type="checkbox"
                  name="active"
                  defaultChecked={before.active}
                  aria-describedby="active-hint"
                  className="size-5"
                />
                Activa
              </label>
              <p id="active-hint" className="text-sm text-muted-foreground">
                Una persona inactiva no recibe material nuevo, y su historial se
                conserva. Una persona no se elimina.
              </p>
            </div>
          )}
        </div>
      )}
    </RecordForm>
  );
}

/** Read again when the screen opens, so that what is chosen from is current. */
const fresh = (query: { isFetchedAfterMount: boolean; data?: unknown }) =>
  query.isFetchedAfterMount && query.data !== undefined;

export function NewPersonPage() {
  const { organization } = useOrganization();
  const linking = canLinkMembers(organization.role);
  // Needed only to offer the link: who the members are, and who is linked.
  const members = useQuery({
    ...membersQuery(organization.id),
    enabled: linking,
    refetchOnMount: "always",
  });
  const people = useQuery({
    ...peopleQuery(organization.id),
    enabled: linking,
    refetchOnMount: "always",
  });
  const ready = !linking || (fresh(members) && fresh(people));
  return (
    <>
      <PageHeading title="Nueva persona" />
      {ready ? (
        <PersonEditor
          people={people.data ?? []}
          members={linking ? members.data : undefined}
        />
      ) : (
        <Pending queries={[members, people]} />
      )}
    </>
  );
}

export function EditPersonPage() {
  const { personId = "" } = useParams();
  const { organization, paths } = useOrganization();
  const linking = canLinkMembers(organization.role);
  const people = useQuery({
    ...peopleQuery(organization.id),
    refetchOnMount: "always",
  });
  const members = useQuery({
    ...membersQuery(organization.id),
    enabled: linking,
    refetchOnMount: "always",
  });
  const person = people.data?.find(({ id }) => id === personId.toLowerCase());
  const ready = fresh(people) && (!linking || fresh(members));
  // An erased person cannot be changed.
  if (ready && (!person || person.rut === null))
    return (
      <Unavailable
        title="Persona no encontrada"
        message="No se encontró la persona."
        to={paths.people}
        back="Volver a Personas"
      />
    );
  return (
    <>
      <PageHeading title="Editar persona" />
      {ready && people.data ? (
        <>
          <LoadProblem queries={[people, members]} />
          <PersonEditor
            person={person}
            people={people.data}
            members={linking ? members.data : undefined}
          />
        </>
      ) : (
        <Pending queries={[people, members]} />
      )}
    </>
  );
}
