import {
  Link,
  Outlet,
  useLocation,
  useOutletContext,
  useParams,
} from "react-router";
import { LinkButton } from "../components/link-button.tsx";
import { Problem } from "../components/problem.tsx";
import { Screen } from "../components/screen.tsx";
import { InventoryNavigation } from "../inventory/inventory-navigation.tsx";
import { inventoryPaths } from "../inventory/paths.ts";
import { SavedNotice } from "../inventory/saved-notice.tsx";
import { SignOutButton } from "../session/sign-out-button.tsx";
import { useSignedIn } from "../session/signed-in-layout.tsx";
import type { Organization } from "../session/session.ts";
import {
  canManageInventory,
  canManageMaintenance,
  canRecordInspections,
  canRecordMovements,
  findOrganization,
  roleLabel,
} from "./organizations.ts";

export interface OrganizationContext {
  /** Whose screens these are: a save confirms it first. */
  accountId: string;
  organization: Organization;
  /** Whether to offer changes to the inventory. */
  canManage: boolean;
  /** Whether to offer plans, work orders and the checklists of inspection. */
  canMaintain: boolean;
  /** Whether to offer recording an inspection. */
  canInspect: boolean;
  /** Whether to offer assigning, returning and moving assets. */
  canRecordMovements: boolean;
  paths: ReturnType<typeof inventoryPaths>;
}

/** For the screens inside `OrganizationLayout`. */
export const useOrganization = () => useOutletContext<OrganizationContext>();

function AccountEmail({ email }: { email: string }) {
  return (
    <div>
      <dt className="text-muted-foreground">Cuenta</dt>
      <dd className="wrap-anywhere">{email}</dd>
    </div>
  );
}

/** What surrounds every screen of an organization. */
export function OrganizationLayout() {
  const { organizationId } = useParams();
  const { account, organizations } = useSignedIn();
  const { pathname } = useLocation();
  const organization = findOrganization(organizations, organizationId);

  // Never had it, or no longer has it: nothing of it is shown.
  if (!organization)
    return (
      <Screen title="Sin acceso">
        <Problem message="Su cuenta no tiene acceso a esta organización." />
        <Link to="/organizaciones" className="underline underline-offset-4">
          Ver sus organizaciones
        </Link>
        <dl>
          <AccountEmail email={account.email} />
        </dl>
        <SignOutButton />
      </Screen>
    );

  const context: OrganizationContext = {
    accountId: account.id,
    organization,
    canManage: canManageInventory(organization.role),
    canMaintain: canManageMaintenance(organization.role),
    canInspect: canRecordInspections(organization.role),
    canRecordMovements: canRecordMovements(organization.role),
    paths: inventoryPaths(organization.id),
  };
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-4 p-4">
      <header className="flex flex-col gap-3 border-b pb-4">
        <p className="text-lg font-semibold wrap-anywhere">
          {organization.name}
        </p>
        <dl className="flex flex-wrap gap-x-6 gap-y-2 text-sm">
          <div>
            <dt className="text-muted-foreground">Rol</dt>
            <dd>{roleLabel(organization.role)}</dd>
          </div>
          <AccountEmail email={account.email} />
        </dl>
        <div className="flex flex-wrap items-start gap-2">
          <LinkButton to="/escanear">Escanear código QR</LinkButton>
          {organizations.length > 1 && (
            <LinkButton to="/organizaciones" variant="outline">
              Cambiar de organización
            </LinkButton>
          )}
          <div className="flex flex-col gap-2">
            <SignOutButton />
          </div>
        </div>
      </header>
      <InventoryNavigation
        paths={context.paths}
        canManage={context.canManage}
      />
      <main className="flex flex-col gap-4">
        <SavedNotice />
        {/* A screen never carries what it had to another address. */}
        <Outlet key={pathname} context={context} />
      </main>
    </div>
  );
}
