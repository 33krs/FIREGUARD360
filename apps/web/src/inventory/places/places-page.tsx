import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Link } from "react-router";
import { LinkButton } from "../../components/link-button.tsx";
import { useOrganization } from "../../organizations/organization-layout.tsx";
import { LabelPrinter } from "../assets/label-printer.tsx";
import { placesQuery } from "../inventory-store.ts";
import { LoadProblem, Pending } from "../load-state.tsx";
import { PageHeading } from "../page.tsx";
import { placeTree, type PlaceNode } from "./place.ts";

const ACTION = "inline-flex min-h-10 items-center underline underline-offset-4";

/** One level of the tree, and under each place what is inside it. */
function PlaceList({
  places,
  printing,
  onPrint,
}: {
  places: PlaceNode[];
  /** The place whose labels are being asked for. */
  printing: string | undefined;
  onPrint: (placeId: string | undefined) => void;
}) {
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
                <button
                  type="button"
                  className={ACTION}
                  aria-expanded={printing === id}
                  onClick={() => onPrint(printing === id ? undefined : id)}
                >
                  Etiquetas<span className="sr-only"> de {name}</span>
                </button>
              </span>
            )}
          </div>
          {canManage && printing === id && (
            <div
              role="group"
              aria-label={`Etiquetas de ${name}`}
              className="flex flex-col items-start gap-3 rounded-lg border p-3"
            >
              <p className="text-sm">
                Una etiqueta por cada activo de este lugar, con sus lugares
                interiores y sus carros.
              </p>
              <LabelPrinter selection={{ placeId: id }} />
            </div>
          )}
          {children.length > 0 && (
            <div className="border-l pl-3">
              <PlaceList
                places={children}
                printing={printing}
                onPrint={onPrint}
              />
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
  const [printing, setPrinting] = useState<string>();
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
            <PlaceList
              places={placeTree(places.data)}
              printing={printing}
              onPrint={setPrinting}
            />
          ) : (
            <p>Todavía no hay lugares.</p>
          )}
        </>
      )}
    </>
  );
}
