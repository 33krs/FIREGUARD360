import { Link, useParams } from "react-router";
import { Problem } from "../components/problem.tsx";
import { Screen } from "../components/screen.tsx";
import { SignOutButton } from "../session/sign-out-button.tsx";
import { useSignedIn } from "../session/signed-in-layout.tsx";
import { findOrganization, roleLabel } from "./organizations.ts";

/** The home of an organization; its inventory arrives later. */
export function OrganizationPage() {
  const { organizationId } = useParams();
  const { account, organizations } = useSignedIn();
  const organization = findOrganization(organizations, organizationId);
  return (
    <Screen title={organization?.name ?? "Sin acceso"}>
      {!organization && (
        <>
          <Problem message="Su cuenta no tiene acceso a esta organización." />
          <Link to="/organizaciones" className="underline underline-offset-4">
            Ver sus organizaciones
          </Link>
        </>
      )}
      <dl className="flex flex-col gap-2">
        {organization && (
          <div>
            <dt className="text-muted-foreground">Rol</dt>
            <dd>{roleLabel(organization.role)}</dd>
          </div>
        )}
        <div>
          <dt className="text-muted-foreground">Cuenta</dt>
          <dd className="wrap-anywhere">{account.email}</dd>
        </div>
      </dl>
      <SignOutButton />
    </Screen>
  );
}
