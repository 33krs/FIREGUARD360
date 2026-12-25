import { useQuery } from "@tanstack/react-query";
import { LoadProblem, Pending } from "../inventory/load-state.tsx";
import { PageHeading } from "../inventory/page.tsx";
import { useOrganization } from "../organizations/organization-layout.tsx";
import { countText, formatValue } from "./valuation.ts";
import { inventoryValueQuery } from "./valuation-store.ts";

export function ReportsPage() {
  const { organization } = useOrganization();
  const value = useQuery(inventoryValueQuery(organization.id));
  return (
    <>
      <PageHeading title="Reportes" />
      <section
        aria-labelledby="inventory-value"
        className="flex flex-col gap-2"
      >
        <h2 id="inventory-value" className="font-medium">
          Valor actual del inventario
        </h2>
        {!value.data ? (
          <Pending queries={[value]} />
        ) : (
          <>
            <LoadProblem queries={[value]} />
            <p className="text-2xl font-semibold wrap-anywhere">
              {formatValue(value.data.total)}
            </p>
            <p className="text-sm text-muted-foreground">
              {countText(value.data)}
            </p>
            <p className="text-sm text-muted-foreground">
              Depreciación lineal por meses completos. No incluye los activos
              dados de baja.
            </p>
          </>
        )}
      </section>
    </>
  );
}
