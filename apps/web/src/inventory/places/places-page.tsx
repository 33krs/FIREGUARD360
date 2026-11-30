import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router";
import { LinkButton } from "../../components/link-button.tsx";
import { useOrganization } from "../../organizations/organization-layout.tsx";
import { placesQuery } from "../inventory-store.ts";
import { LoadProblem, Pending } from "../load-state.tsx";
import { PageHeading } from "../page.tsx";
import { placeTree, type PlaceNode } from "./place.ts";

const ACTION = "inline-flex min-h-10 items-center underline underline-offset-4";

/** One level of the tree, and under each place what is inside it. */
function PlaceList({ places }: { places: PlaceNode[] }) {
  const { canManage, paths } = useOrganization();
  return (
    <ul className="flex flex-col gap-1">
      {places.map(({ id, name, children }) => (
        <li key={id} className="flex flex-col gap-1">
          <div className="flex min-h-10 flex-wrap items-center justify-between gap-x-3 rounded-lg border px-3">
            <span className="min-w-0 py-2 wrap-anywhere">{name}</span>
            {canManage && (
              <span className="flex gap-3 text-sm">
                <Link to={paths.newPlaceInside(id)} className={ACTION}>
                  Agregar dentro<span className="sr-only"> de {name}</span>
                </Link>
                <Link to={paths.editPlace(id)} className={ACTION}>
                  Editar<span className="sr-only"> {name}</span>
                </Link>
              </span>
            )}
          </div>
          {children.length > 0 && (
            <div className="border-l pl-3">
              <PlaceList places={children} />
            </div>
          )}
        </li>
      ))}
    </ul>
  );
}

export function PlacesPage() {
  const { organization, canManage, paths } = useOrganization();
  const places = useQuery(placesQuery(organization.id));
  return (
    <>
      <PageHeading title="Lugares">
        {canManage && <LinkButton to={paths.newPlace}>Nuevo lugar</LinkButton>}
      </PageHeading>
      {!places.data ? (
        <Pending queries={[places]} />
      ) : (
        <>
          <LoadProblem queries={[places]} />
          {places.data.length ? (
            <PlaceList places={placeTree(places.data)} />
          ) : (
            <p>Todavía no hay lugares.</p>
          )}
        </>
      )}
    </>
  );
}
