import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router";
import { Badge } from "#components/ui/badge";
import { LoadProblem, Pending } from "../inventory/load-state.tsx";
import { PageHeading } from "../inventory/page.tsx";
import { useOrganization } from "../organizations/organization-layout.tsx";
import { dueText, lastDoneText, type DueItem } from "./due.ts";
import { dueQuery } from "./maintenance-store.ts";
import { OpenOrders } from "./open-orders.tsx";

const count = (shown: number) =>
  shown === 1 ? "1 pendiente" : `${shown} pendientes`;

function DueList({
  id,
  title,
  items,
}: {
  /** What ties the heading to its section; a word, as a list of them is read. */
  id: string;
  title: string;
  items: DueItem[];
}) {
  const { paths } = useOrganization();
  const heading = `due-${id}`;
  return (
    <section aria-labelledby={heading} className="flex flex-col gap-2">
      <h2 id={heading} className="font-medium">
        {title}
      </h2>
      <p role="status" className="text-sm text-muted-foreground">
        {items.length ? count(items.length) : "Ninguna."}
      </p>
      {items.length > 0 && (
        <ul className="divide-y rounded-lg border">
          {items.map((item) => (
            <li
              key={`${item.planId}-${item.assetId}`}
              className="flex flex-col gap-1 px-3 py-2"
            >
              <div className="flex flex-wrap items-center gap-2">
                <Link
                  to={paths.asset(item.assetId)}
                  className="min-h-10 content-center underline underline-offset-4 wrap-anywhere"
                >
                  {item.assetCode} — {item.assetName}
                </Link>
                {item.overdue && <Badge variant="secondary">Vencida</Badge>}
              </div>
              <span className="wrap-anywhere">{item.planName}</span>
              <span className="text-sm text-muted-foreground">
                {dueText(item)}. {lastDoneText(item)}.
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/**
 * What is overdue and what falls due, by plan and asset. The API works it out
 * when asked: nothing is generated on its own.
 */
export function MaintenancePage() {
  const { organization } = useOrganization();
  const due = useQuery(dueQuery(organization.id));
  return (
    <>
      <PageHeading title="Mantenciones pendientes" />
      <section aria-labelledby="open-orders" className="flex flex-col gap-2">
        <h2 id="open-orders" className="font-medium">
          Órdenes abiertas
        </h2>
        <OpenOrders empty="No hay órdenes abiertas." />
      </section>
      {!due.data ? (
        <Pending queries={[due]} />
      ) : (
        <>
          <LoadProblem queries={[due]} />
          {due.data.length === 0 && (
            <p role="status">
              No hay mantenciones vencidas ni por vencer. Se calculan a partir
              de los planes activos.
            </p>
          )}
          {due.data.length > 0 && (
            <>
              <DueList
                id="overdue"
                title="Vencidas"
                items={due.data.filter(({ overdue }) => overdue)}
              />
              <DueList
                id="upcoming"
                title="Por vencer"
                items={due.data.filter(({ overdue }) => !overdue)}
              />
            </>
          )}
        </>
      )}
    </>
  );
}
