import { useQuery } from "@tanstack/react-query";
import { Link, Navigate, useLocation, useParams } from "react-router";
import { Problem } from "../components/problem.tsx";
import { Screen } from "../components/screen.tsx";
import { useSignedIn } from "../session/signed-in-layout.tsx";
import { isAnothersWayBack } from "../session/way-back.ts";
import { qrQuery } from "./inventory-store.ts";
import { Pending } from "./load-state.tsx";
import { isNotFound } from "./messages.ts";
import { inventoryPaths } from "./paths.ts";

/** What `/q/{token}`, the address in a QR code, shows until the asset opens. */
export function QrPage() {
  const { token = "" } = useParams();
  const { account } = useSignedIn();
  const { state } = useLocation();
  const another = isAnothersWayBack(state, account.id);
  const scan = useQuery({ ...qrQuery(token), enabled: !another });

  if (another) return <Navigate to="/organizaciones" replace />;
  if (scan.data) {
    const { organizationId, assetId } = scan.data;
    // In place of this address, so that going back does not scan again.
    return (
      <Navigate to={inventoryPaths(organizationId).asset(assetId)} replace />
    );
  }
  return (
    <Screen title="Código QR">
      {isNotFound(scan.error) ? (
        // The same whether the code exists or not.
        <Problem message="No se encontró ningún activo con este código QR." />
      ) : (
        <Pending queries={[scan]} />
      )}
      <Link to="/" className="underline underline-offset-4">
        Volver al inicio
      </Link>
    </Screen>
  );
}
