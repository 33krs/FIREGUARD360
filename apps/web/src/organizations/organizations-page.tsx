import { cn } from "cn";
import { Link, Navigate } from "react-router";
import { buttonVariants } from "#components/ui/button";
import { LinkButton } from "../components/link-button.tsx";
import { Screen } from "../components/screen.tsx";
import { SignOutButton } from "../session/sign-out-button.tsx";
import { useSignedIn } from "../session/signed-in-layout.tsx";
import {
  onlyOrganization,
  organizationPath,
  roleLabel,
} from "./organizations.ts";

export function OrganizationsPage() {
  const { account, organizations } = useSignedIn();
  const only = onlyOrganization(organizations);
  if (only) return <Navigate to={organizationPath(only.id)} replace />;
  return (
    <Screen
      title={
        organizations.length ? "Elija una organización" : "Sin organizaciones"
      }
    >
      {organizations.length ? (
        <ul className="flex flex-col gap-2">
          {organizations.map(({ id, name, role }) => (
            <li key={id}>
              <Link
                to={organizationPath(id)}
                // `cn` lets these override the button's own sizes and border.
                className={cn(
                  buttonVariants({ variant: "outline" }),
                  "h-auto min-h-10 w-full flex-col items-start py-2 text-left whitespace-normal",
                )}
              >
                <span className="w-full wrap-anywhere">{name}</span>
                <span className="text-muted-foreground">{roleLabel(role)}</span>
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <p>
          Su cuenta no pertenece a ninguna organización. Para ingresar a una,
          pida una invitación a quien la administra.
        </p>
      )}
      {organizations.length > 0 && (
        // A code says which organization it belongs to, so none is chosen first.
        <LinkButton to="/escanear">Escanear código QR</LinkButton>
      )}
      <p className="text-muted-foreground wrap-anywhere">{account.email}</p>
      <SignOutButton />
    </Screen>
  );
}
