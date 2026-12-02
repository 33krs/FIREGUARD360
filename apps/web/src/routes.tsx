import { Link, Navigate, type RouteObject } from "react-router";
import { Button } from "#components/ui/button";
import { Problem } from "./components/problem.tsx";
import { Screen } from "./components/screen.tsx";
import { QrPage } from "./inventory/qr-page.tsx";
import { inventoryRoutes } from "./inventory/routes.tsx";
import { ScanPage } from "./inventory/scan/scan-page.tsx";
import { OrganizationLayout } from "./organizations/organization-layout.tsx";
import { OrganizationsPage } from "./organizations/organizations-page.tsx";
import { LoginPage } from "./session/login-page.tsx";
import { SignedInLayout } from "./session/signed-in-layout.tsx";

function NotFoundPage() {
  return (
    <Screen title="Página no encontrada">
      <Link to="/" className="underline underline-offset-4">
        Volver al inicio
      </Link>
    </Screen>
  );
}

/** Instead of a blank page when a screen fails to render. */
function UnexpectedProblem() {
  return (
    <Screen title="FireGuard360">
      <Problem message="Ocurrió un error inesperado." />
      <Button className="h-10" onClick={() => window.location.reload()}>
        Recargar la página
      </Button>
    </Screen>
  );
}

// What visitors see in the address bar is in Spanish, like `/invitacion`.
export const routes: RouteObject[] = [
  {
    ErrorBoundary: UnexpectedProblem,
    children: [
      { path: "/ingresar", Component: LoginPage },
      {
        Component: SignedInLayout,
        children: [
          { path: "/", element: <Navigate to="/organizaciones" replace /> },
          { path: "/organizaciones", Component: OrganizationsPage },
          // The address inside a QR code, so it is short and stays as it is.
          { path: "/q/:token", Component: QrPage },
          { path: "/escanear", Component: ScanPage },
          {
            path: "/organizaciones/:organizationId",
            Component: OrganizationLayout,
            children: inventoryRoutes,
          },
        ],
      },
      { path: "*", Component: NotFoundPage },
    ],
  },
];
