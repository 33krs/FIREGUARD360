// Read under the inventory's key, so that whatever refreshes the inventory
// refreshes the alerts too.
import {
  get,
  inventoryKey,
  type Asking,
} from "../inventory/inventory-store.ts";
import { readAlerts } from "./alerts.ts";

export const alertsQuery = (organizationId: string) => ({
  queryKey: [...inventoryKey(organizationId), "alerts"],
  queryFn: (asking: Asking) =>
    get(asking, `/api/v1/organizations/${organizationId}/alerts`, readAlerts),
});
