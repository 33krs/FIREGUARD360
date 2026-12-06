import { useInfiniteQuery } from "@tanstack/react-query";
import { Link } from "react-router";
import { Badge } from "#components/ui/badge";
import { LoadMore, retrying } from "../inventory/assets/asset-paging.tsx";
import { LoadProblem } from "../inventory/load-state.tsx";
import { formatMoment } from "../inventory/movements/movement.ts";
import { useOrganization } from "../organizations/organization-layout.tsx";
import {
  answerText,
  outcomeText,
  signatureText,
  type Inspection,
} from "./inspection.ts";
import { inspectionsQuery } from "./maintenance-store.ts";

/** One inspection: how it ended, who signed it and what was found, item by item. */
function InspectionEntry({ inspection }: { inspection: Inspection }) {
  const { paths } = useOrganization();
  const { outcome, signature, results, correctiveOrderId } = inspection;
  return (
    <li className="px-3 py-2">
      <details>
        <summary className="flex min-h-10 cursor-pointer flex-wrap items-center gap-2">
          <span>{formatMoment(signature.signedAt)}</span>
          <Badge variant={outcome === "APROBADA" ? "outline" : "destructive"}>
            {outcomeText(outcome)}
          </Badge>
        </summary>
        <div className="flex flex-col gap-2 pb-2">
          <p className="text-sm">{signatureText(signature)}.</p>
          <ul className="flex flex-col gap-1 text-sm">
            {results.map((result, index) => (
              <li key={index} className="wrap-anywhere">
                <span className="font-medium">{answerText(result.answer)}</span>
                {result.critical && " (crítico)"}: {result.text}
                {result.note && <> — {result.note}</>}
              </li>
            ))}
          </ul>
          {correctiveOrderId && (
            <p className="text-sm">
              Abrió una orden correctiva.{" "}
              <Link
                to={paths.ordersOf(inspection.assetId)}
                className="underline underline-offset-4"
              >
                Ver las órdenes del activo
              </Link>
            </p>
          )}
        </div>
      </details>
    </li>
  );
}

/** The inspections of an asset, the latest first, a page at a time. */
export function InspectionHistory({ assetId }: { assetId: string }) {
  const { organization } = useOrganization();
  const inspections = useInfiniteQuery(
    inspectionsQuery(organization.id, assetId),
  );
  const rows = inspections.data?.pages.flatMap((page) => page.inspections);
  return (
    <>
      <LoadProblem queries={[retrying(inspections)]} />
      {!rows ? (
        // Reading it failed, which the problem above says, or it is on its way.
        !inspections.isError && <p role="status">Cargando…</p>
      ) : rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          Todavía no tiene inspecciones.
        </p>
      ) : (
        <>
          <ul className="w-full divide-y rounded-lg border">
            {rows.map((inspection) => (
              <InspectionEntry key={inspection.id} inspection={inspection} />
            ))}
          </ul>
          <LoadMore pages={inspections} />
        </>
      )}
    </>
  );
}
