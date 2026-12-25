// Read under the inventory's key, so that whatever refreshes the inventory
// refreshes what it is worth too.
import {
  get,
  inventoryKey,
  type Asking,
} from "../inventory/inventory-store.ts";
import { readAssetValue, readInventoryValue } from "./valuation.ts";

export const inventoryValueQuery = (organizationId: string) => ({
  queryKey: [...inventoryKey(organizationId), "valuation"],
  queryFn: (asking: Asking) =>
    get(
      asking,
      `/api/v1/organizations/${organizationId}/valuation`,
      readInventoryValue,
    ),
});

export const assetValueQuery = (organizationId: string, assetId: string) => ({
  queryKey: [...inventoryKey(organizationId), "valuation", assetId],
  queryFn: (asking: Asking) =>
    get(
      asking,
      `/api/v1/organizations/${organizationId}/assets/${assetId}/valuation`,
      readAssetValue,
    ),
});
