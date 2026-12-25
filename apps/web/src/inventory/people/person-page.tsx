import { useQuery } from "@tanstack/react-query";
import { Link, useParams } from "react-router";
import { Badge } from "#components/ui/badge";
import { LinkButton } from "../../components/link-button.tsx";
import { useOrganization } from "../../organizations/organization-layout.tsx";
import { canErasePeople } from "../../organizations/organizations.ts";
import { formatDay } from "../assets/asset.ts";
import { dayOf } from "../assets/asset-decommission.ts";
import { holdingsQuery, peopleQuery } from "../inventory-store.ts";
import { LoadProblem, Pending } from "../load-state.tsx";
import { isNotFound } from "../messages.ts";
import { BackLink, PageHeading, Unavailable } from "../page.tsx";
import { PersonErasure } from "./person-erasure.tsx";
import { PersonSheet } from "./person-sheet.tsx";
import { rutLabel } from "./person.ts";

/** A person and what they hold now: the assets assigned to them. */
export function PersonPage() {
  const { personId = "" } = useParams();
  const { organization, canManage, paths } = useOrganization();
  const people = useQuery(peopleQuery(organization.id));
  const holdings = useQuery(holdingsQuery(organization.id, personId));
  const person = people.data?.find(({ id }) => id === personId.toLowerCase());

  if ((people.data && !person) || isNotFound(holdings.error))
    return (
      <Unavailable
        title="Persona no encontrada"
        message="No se encontró la persona."
        to={paths.people}
        back="Volver a Personas"
      />
    );
  if (!person)
    return (
      <>
        <PageHeading title="Persona" />
        <Pending queries={[people]} />
        <BackLink to={paths.people}>Volver a Personas</BackLink>
      </>
    );
  return (
    <>
      <PageHeading title={person.name}>
        {canManage && person.rut !== null && (
          <LinkButton to={paths.editPerson(person.id)}>Editar</LinkButton>
        )}
      </PageHeading>
      <LoadProblem queries={[people]} />
      <dl className="grid gap-3 sm:grid-cols-2">
        <div>
          <dt className="text-sm text-muted-foreground">RUT</dt>
          <dd>{rutLabel(person.rut)}</dd>
        </div>
        <div>
          <dt className="text-sm text-muted-foreground">Estado</dt>
          <dd>
            {person.active ? (
              "Activa"
            ) : (
              <Badge variant="outline">Inactiva</Badge>
            )}
          </dd>
        </div>
      </dl>
      <section
        aria-labelledby="holdings-title"
        className="flex flex-col items-start gap-3"
      >
        <h2 id="holdings-title" className="font-medium">
          Material asignado
        </h2>
        {!holdings.data ? (
          <Pending queries={[holdings]} />
        ) : holdings.data.length ? (
          <ul className="flex w-full flex-col divide-y rounded-lg border">
            {holdings.data.map(({ assetId, code, name, since, dueOn }) => (
              <li key={assetId} className="flex flex-col gap-1 p-3">
                <span className="wrap-anywhere">
                  <Link
                    to={paths.asset(assetId)}
                    className="underline underline-offset-4"
                  >
                    {code}
                  </Link>{" "}
                  · {name}
                </span>
                <span className="text-sm text-muted-foreground">
                  Desde el {formatDay(dayOf(new Date(since)))}.
                  {dueOn && ` Debe volver el ${formatDay(dueOn)}.`}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p>No tiene material asignado.</p>
        )}
        {canManage && !!holdings.data?.length && (
          <PersonSheet
            // A sheet made before anything it says changed is not offered.
            key={JSON.stringify([person, holdings.data])}
            personId={person.id}
          />
        )}
      </section>
      {person.rut === null ? (
        <p className="text-sm text-muted-foreground">
          Sus datos personales fueron eliminados.
        </p>
      ) : (
        canErasePeople(organization.role) &&
        holdings.data && (
          <PersonErasure person={person} held={holdings.data.length} />
        )
      )}
      <BackLink to={paths.people}>Volver a Personas</BackLink>
    </>
  );
}
