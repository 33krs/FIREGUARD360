import { useState } from "react";
import { Outlet } from "react-router";
import { useOrganization } from "../organizations/organization-layout.tsx";
import { Unavailable } from "../inventory/page.tsx";

/**
 * The screens that change maintenance. One that was open stays when the role is
 * lost, so that nothing typed disappears; its form says so, and the API
 * refuses anyway.
 */
export function MaintainersOnly() {
  const context = useOrganization();
  const [opened, setOpened] = useState(context.canMaintain);
  if (context.canMaintain && !opened) setOpened(true);
  if (!opened)
    return (
      <Unavailable
        title="Sin permiso"
        message="Su rol no permite hacer cambios en las mantenciones."
        to={context.paths.maintenance}
        back="Volver a Mantenciones"
      />
    );
  return <Outlet context={context} />;
}
