// What is read and changed of maintenance. It follows the inventory's store: a
// query is keyed by its organization (and under the inventory's key, so that
// whatever refreshes the inventory refreshes this too), and a change puts
// nothing in a cache: what is shown is read again.
import type { QueryClient } from "@tanstack/react-query";
import { ApiError } from "../api/http.ts";
import { UUID } from "../inventory/identifier.ts";
import {
  call,
  get,
  inventoryKey,
  type Asking,
} from "../inventory/inventory-store.ts";
import { confirmAccount } from "../session/session-store.ts";
import { readDue } from "./due.ts";
import { readPlan, readPlans, type Plan } from "./plan.ts";

export const maintenanceKey = (organizationId: string) =>
  [...inventoryKey(organizationId), "maintenance"] as const;

const address = (organizationId: string, path: string) =>
  `/api/v1/organizations/${organizationId}/maintenance/${path}`;

/** Every plan of the organization, archived ones included. */
export const plansQuery = (organizationId: string) => ({
  queryKey: [...maintenanceKey(organizationId), "plans"],
  queryFn: (asking: Asking) =>
    get(asking, address(organizationId, "plans"), readPlans),
});

/** The identifier comes from the address bar, so it is checked first. */
export function planQuery(organizationId: string, planId: string) {
  const id = planId.toLowerCase();
  return {
    queryKey: [...maintenanceKey(organizationId), "plans", id],
    queryFn: async (asking: Asking) => {
      if (!UUID.test(id)) throw new ApiError(404);
      return get(asking, address(organizationId, `plans/${id}`), readPlan);
    },
  };
}

/** What is overdue or falling due, worked out when asked. */
export const dueQuery = (organizationId: string) => ({
  queryKey: [...maintenanceKey(organizationId), "due"],
  queryFn: (asking: Asking) =>
    get(asking, address(organizationId, "due"), readDue),
});

/** What a form of maintenance saves. */
export interface PlanChange {
  /** Whose screen it was typed on. */
  account: string;
  /** The plan to change; left out to create one. */
  id?: string;
  body: Record<string, unknown>;
}

/**
 * A new plan, or the changes of one. The API answers with the plan; anything
 * else, such as a proxy's page, does not show that it was saved.
 */
export async function savePlan(
  client: QueryClient,
  organizationId: string,
  { account, id, body }: PlanChange,
): Promise<Plan> {
  await confirmAccount(client, account);
  const saved = await call(
    client,
    address(organizationId, id ? `plans/${id}` : "plans"),
    {
      method: id ? "PATCH" : "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    },
  );
  const plan = readPlan(saved);
  if (!plan) throw new ApiError(200);
  return plan;
}
