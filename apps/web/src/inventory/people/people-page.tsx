import { useQuery } from "@tanstack/react-query";
import type { SubmitEvent } from "react";
import { Link, useSearchParams } from "react-router";
import { Badge } from "#components/ui/badge";
import { Input } from "#components/ui/input";
import { Field } from "../../components/field.tsx";
import { LinkButton } from "../../components/link-button.tsx";
import { useOrganization } from "../../organizations/organization-layout.tsx";
import { peopleQuery } from "../inventory-store.ts";
import { LoadProblem, Pending } from "../load-state.tsx";
import { PageHeading } from "../page.tsx";
import { matchPeople, rutLabel } from "./person.ts";

const count = (shown: number) =>
  shown === 1 ? "1 persona" : `${shown} personas`;

export function PeoplePage() {
  const { organization, canManage, paths } = useOrganization();
  const people = useQuery(peopleQuery(organization.id));
  // What was typed lives in the address, so that a reload keeps the search.
  const [params, setParams] = useSearchParams();
  const search = params.get("q") ?? "";
  const shown = people.data ? matchPeople(people.data, search) : [];
  return (
    <>
      <PageHeading title="Personas">
        {canManage && (
          <LinkButton to={paths.newPerson}>Nueva persona</LinkButton>
        )}
      </PageHeading>
      {!people.data ? (
        <Pending queries={[people]} />
      ) : (
        <>
          <LoadProblem queries={[people]} />
          <form
            role="search"
            aria-label="Buscar personas"
            noValidate
            onSubmit={(event: SubmitEvent<HTMLFormElement>) =>
              event.preventDefault()
            }
          >
            <Field
              name="buscar"
              label="Buscar"
              hint="Por nombre o RUT. Se ignoran mayúsculas y tildes."
            >
              {(control) => (
                <Input
                  {...control}
                  type="search"
                  value={search}
                  onChange={(event) =>
                    setParams(
                      event.target.value ? { q: event.target.value } : {},
                      { replace: true },
                    )
                  }
                  autoComplete="off"
                  className="h-10"
                />
              )}
            </Field>
          </form>
          <p role="status" className="text-sm text-muted-foreground">
            {shown.length
              ? count(shown.length)
              : people.data.length
                ? "Ninguna persona coincide con la búsqueda."
                : "Todavía no hay personas registradas."}
          </p>
          {shown.length > 0 && (
            <ul className="divide-y rounded-lg border">
              {shown.map(({ id, name, rut, active }) => (
                <li
                  key={id}
                  className="flex min-h-10 flex-wrap items-center justify-between gap-x-3 gap-y-1 px-3 py-2"
                >
                  <div className="flex min-w-0 flex-col">
                    <Link
                      to={paths.person(id)}
                      className="underline-offset-4 wrap-anywhere hover:underline"
                    >
                      {name}
                    </Link>
                    <span className="text-sm text-muted-foreground">
                      {rutLabel(rut)}
                    </span>
                  </div>
                  <div className="flex items-center gap-3">
                    {!active && <Badge variant="outline">Inactiva</Badge>}
                    {canManage && rut !== null && (
                      <Link
                        to={paths.editPerson(id)}
                        className="inline-flex min-h-10 items-center underline underline-offset-4"
                      >
                        Editar<span className="sr-only"> {name}</span>
                      </Link>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </>
  );
}
