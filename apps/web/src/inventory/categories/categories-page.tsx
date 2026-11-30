import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router";
import { LinkButton } from "../../components/link-button.tsx";
import { useOrganization } from "../../organizations/organization-layout.tsx";
import { categoriesQuery } from "../inventory-store.ts";
import { LoadProblem, Pending } from "../load-state.tsx";
import { PageHeading } from "../page.tsx";
import { categoriesByGroup } from "./category.ts";

export function CategoriesPage() {
  const { organization, canManage, paths } = useOrganization();
  const categories = useQuery(categoriesQuery(organization.id));
  return (
    <>
      <PageHeading title="Categorías">
        {canManage && (
          <LinkButton to={paths.newCategory}>Nueva categoría</LinkButton>
        )}
      </PageHeading>
      {!categories.data ? (
        <Pending queries={[categories]} />
      ) : (
        <>
          <LoadProblem queries={[categories]} />
          {categoriesByGroup(categories.data).map((group) => (
            <section
              key={group.group}
              aria-labelledby={group.group}
              className="flex flex-col gap-2"
            >
              <h2 id={group.group} className="font-medium">
                {group.label}
              </h2>
              {group.categories.length ? (
                <ul className="divide-y rounded-lg border">
                  {group.categories.map(({ id, name }) => (
                    <li
                      key={id}
                      className="flex min-h-10 items-center justify-between gap-3 px-3"
                    >
                      <span className="min-w-0 py-2 wrap-anywhere">{name}</span>
                      {canManage && (
                        <Link
                          to={paths.editCategory(id)}
                          className="inline-flex min-h-10 items-center underline underline-offset-4"
                        >
                          Editar<span className="sr-only"> {name}</span>
                        </Link>
                      )}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-muted-foreground">
                  Sin categorías en este grupo.
                </p>
              )}
            </section>
          ))}
        </>
      )}
    </>
  );
}
