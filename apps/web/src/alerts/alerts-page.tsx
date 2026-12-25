import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router";
import { LoadProblem, Pending } from "../inventory/load-state.tsx";
import { PageHeading } from "../inventory/page.tsx";
import { useOrganization } from "../organizations/organization-layout.tsx";
import { alertSections, alertText } from "./alerts.ts";
import { alertsQuery } from "./alerts-store.ts";

const count = (shown: number) => (shown === 1 ? "1 aviso" : `${shown} avisos`);

/** What there is to act on today. Nothing is marked as read. */
export function AlertsPage() {
  const { organization, paths } = useOrganization();
  const alerts = useQuery(alertsQuery(organization.id));
  return (
    <>
      <PageHeading title="Avisos" />
      {!alerts.data ? (
        <Pending queries={[alerts]} />
      ) : (
        <>
          <LoadProblem queries={[alerts]} />
          {alerts.data.length === 0 && (
            <p role="status">No hay avisos vigentes.</p>
          )}
          {alertSections(alerts.data).map(({ kind, title, items }) => (
            <section
              key={kind}
              aria-labelledby={`alerts-${kind}`}
              className="flex flex-col gap-2"
            >
              <h2 id={`alerts-${kind}`} className="font-medium">
                {title}
              </h2>
              <p role="status" className="text-sm text-muted-foreground">
                {count(items.length)}
              </p>
              <ul className="divide-y rounded-lg border">
                {items.map((alert) => (
                  <li
                    key={`${alert.subjectId}-${alert.assetId}`}
                    className="flex flex-col gap-1 px-3 py-2"
                  >
                    <Link
                      to={paths.asset(alert.assetId)}
                      className="min-h-10 content-center underline underline-offset-4 wrap-anywhere"
                    >
                      {alert.assetCode} — {alert.assetName}
                    </Link>
                    {alert.planName && (
                      <span className="wrap-anywhere">{alert.planName}</span>
                    )}
                    <span className="text-sm text-muted-foreground">
                      {alertText(alert)}.
                    </span>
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
