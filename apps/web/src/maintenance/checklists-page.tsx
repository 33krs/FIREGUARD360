import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router";
import { categoriesByGroup } from "../inventory/categories/category.ts";
import { categoriesQuery } from "../inventory/inventory-store.ts";
import { LoadProblem, Pending } from "../inventory/load-state.tsx";
import { PageHeading } from "../inventory/page.tsx";
import { useOrganization } from "../organizations/organization-layout.tsx";

/**
 * The categories, each with the way to its checklist: the list of items an
 * inspection of its assets goes through. Whether one has a checklist is told on
 * its own screen, so this does not ask for them all.
 */
export function ChecklistsPage() {
  const { organization, paths } = useOrganization();
  const categories = useQuery(categoriesQuery(organization.id));
  return (
    <>
      <PageHeading title="Pautas de inspección" />
      <p className="text-sm text-muted-foreground">
        La pauta de una categoría es la lista de ítems que se revisan al
        inspeccionar sus activos.
      </p>
      {!categories.data ? (
        <Pending queries={[categories]} />
      ) : (
        <>
          <LoadProblem queries={[categories]} />
          {categoriesByGroup(categories.data)
            .filter(({ categories }) => categories.length > 0)
            .map((group) => (
              <section
                key={group.group}
                aria-labelledby={group.group}
                className="flex flex-col gap-2"
              >
                <h2 id={group.group} className="font-medium">
                  {group.label}
                </h2>
                <ul className="divide-y rounded-lg border">
                  {group.categories.map(({ id, name }) => (
                    <li
                      key={id}
                      className="flex min-h-10 items-center justify-between gap-3 px-3"
                    >
                      <span className="min-w-0 py-2 wrap-anywhere">{name}</span>
                      <Link
                        to={paths.checklistOf(id)}
                        className="inline-flex min-h-10 items-center underline underline-offset-4"
                      >
                        Ver la pauta<span className="sr-only"> de {name}</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              </section>
            ))}
        </>
      )}
    </>
  );
}
