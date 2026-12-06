import { Outlet } from "react-router";
import { useOrganization } from "../organizations/organization-layout.tsx";
import { MaintenanceNavigation } from "./maintenance-navigation.tsx";

/** What the screens of maintenance share: the way between them. */
export function MaintenanceLayout() {
  const context = useOrganization();
  return (
    <>
      <MaintenanceNavigation
        paths={context.paths}
        canMaintain={context.canMaintain}
      />
      <Outlet context={context} />
    </>
  );
}
