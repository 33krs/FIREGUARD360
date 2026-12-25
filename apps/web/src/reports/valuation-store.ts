// Read under the inventory's key, so that whatever refreshes the inventory
// refreshes what it is worth too. Kept only while shown (`gcTime`): after an
// edit, the old value would come back next to the new cost.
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
  gcTime: 0,
});

export const assetValueQuery = (organizationId: string, assetId: string) => ({
  queryKey: [...inventoryKey(organizationId), "valuation", assetId],
  queryFn: (asking: Asking) =>
    get(
      asking,
      `/api/v1/organizations/${organizationId}/assets/${assetId}/valuation`,
      readAssetValue,
    ),
  gcTime: 0,
});
