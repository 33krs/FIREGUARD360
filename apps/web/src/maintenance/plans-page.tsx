import { useQueries, useQuery } from "@tanstack/react-query";
import { Link } from "react-router";
import { Badge } from "#components/ui/badge";
import { LinkButton } from "../components/link-button.tsx";
import { formatDay } from "../inventory/assets/asset.ts";
import { assetQuery, categoriesQuery } from "../inventory/inventory-store.ts";
import { LoadProblem, Pending } from "../inventory/load-state.tsx";
import { PageHeading } from "../inventory/page.tsx";
import { useOrganization } from "../organizations/organization-layout.tsx";
import { intervalText } from "./plan.ts";
import { plansQuery } from "./maintenance-store.ts";

const count = (shown: number) => (shown === 1 ? "1 plan" : `${shown} planes`);

export function PlansPage() {
  const { organization, canMaintain, paths } = useOrganization();
  const plans = useQuery(plansQuery(organization.id));
  const categories = useQuery(categoriesQuery(organization.id));
  // The assets that plans of one asset are for, to name them.
  const assetIds = [
    ...new Set((plans.data ?? []).flatMap(({ assetId }) => assetId ?? [])),
  ];
  const assets = useQueries({
    queries: assetIds.map((id) => assetQuery(organization.id, id)),
  });
  const assetNames = new Map(
    assets.flatMap(({ data }) =>
      data ? [[data.id, `${data.code} — ${data.name}`] as const] : [],
    ),
  );
  const categoryNames = new Map(
    (categories.data ?? []).map(({ id, name }) => [id, name]),
  );
  return (
    <>
      <PageHeading title="Planes de mantención">
        {canMaintain && <LinkButton to={paths.newPlan}>Nuevo plan</LinkButton>}
      </PageHeading>
      {!plans.data ? (
        <Pending queries={[plans]} />
      ) : (
        <>
          <LoadProblem queries={[plans, categories]} />
          <p role="status" className="text-sm text-muted-foreground">
            {plans.data.length
              ? count(plans.data.length)
              : "Todavía no hay planes de mantención."}
          </p>
          {plans.data.length > 0 && (
            <ul className="divide-y rounded-lg border">
              {plans.data.map((plan) => (
                <li
                  key={plan.id}
                  className="flex flex-wrap items-center justify-between gap-3 px-3 py-2"
                >
                  <div className="flex min-w-0 flex-col gap-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-medium wrap-anywhere">
                        {plan.name}
                      </span>
                      {!plan.active && (
                        <Badge variant="outline">Archivado</Badge>
                      )}
                    </div>
                    <span className="text-sm wrap-anywhere">
                      {plan.categoryId ? (
                        <>
                          Categoría:{" "}
                          {categoryNames.get(plan.categoryId) ?? "desconocida"}
                        </>
                      ) : (
                        <>
                          Activo:{" "}
                          <Link
                            to={paths.asset(plan.assetId ?? "")}
                            className="underline underline-offset-4"
                          >
                            {assetNames.get(plan.assetId ?? "") ?? "ver activo"}
                          </Link>
                        </>
                      )}
                    </span>
                    <span className="text-sm text-muted-foreground">
                      {intervalText(plan)}. Primera fecha:{" "}
                      {formatDay(plan.firstDate)}.
                    </span>
                  </div>
                  {canMaintain && (
                    <Link
                      to={paths.editPlan(plan.id)}
                      className="inline-flex min-h-10 items-center underline underline-offset-4"
                    >
                      Editar<span className="sr-only"> {plan.name}</span>
                    </Link>
                  )}
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </>
  );
}
