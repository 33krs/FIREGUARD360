import { useState } from "react";
import { Outlet } from "react-router";
import { useOrganization } from "../organizations/organization-layout.tsx";
import { Unavailable } from "./page.tsx";

/**
 * The editing screens. One that was open stays when the role is lost, so that
 * nothing typed disappears; its form says so, and the API refuses anyway.
 */
export function ManagersOnly() {
  const context = useOrganization();
  const [opened, setOpened] = useState(context.canManage);
  if (context.canManage && !opened) setOpened(true);
  if (!opened)
    return (
      <Unavailable
        title="Sin permiso"
        message="Su rol no permite hacer cambios en el inventario."
        to={context.paths.assets}
        back="Volver a Activos"
      />
    );
  return <Outlet context={context} />;
}
