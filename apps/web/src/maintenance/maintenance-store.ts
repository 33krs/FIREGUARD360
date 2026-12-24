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
import { readChecklistOf, type Checklist } from "./checklist.ts";
import { readDue } from "./due.ts";
import {
  readInspectionOf,
  readInspectionPage,
  type Inspection,
} from "./inspection.ts";
import {
  ordersQueryString,
  readOrderOf,
  readOrderPage,
  type Order,
  type OrderFilters,
} from "./order.ts";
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

/** What the history of orders is given besides: where the page starts. */
interface PageAsking extends Asking {
  /** The cursor the previous page ended with; none for the first page. */
  pageParam: string | undefined;
}

/**
 * The orders that match the filters, newest first, a page at a time: each page
 * says where the next begins.
 */
export const ordersQuery = (organizationId: string, filters: OrderFilters) => ({
  queryKey: [...maintenanceKey(organizationId), "orders", filters],
  initialPageParam: undefined as string | undefined,
  queryFn: ({ pageParam, ...asking }: PageAsking) =>
    get(
      asking,
      `${address(organizationId, "orders")}${ordersQueryString(filters, pageParam)}`,
      readOrderPage,
    ),
  getNextPageParam: ({ nextCursor }: { nextCursor: string | null }) =>
    nextCursor ?? undefined,
});

/**
 * The key of what changes an order, so that a change sent before the screen
 * was left and opened again is still known to be under way. Of one asset, or,
 * without one, of every order.
 */
export const orderKey = (organizationId: string, assetId?: string) =>
  ["order", organizationId, ...(assetId ? [assetId] : [])] as const;

/**
 * The order an answer holds; anything else, such as a proxy's page, is not it.
 * Whatever happened, what the server holds now is read again before this
 * returns: an asset enters or leaves maintenance with its orders, and a doubtful
 * answer says nothing of whether it was made.
 */
async function changed(
  client: QueryClient,
  organizationId: string,
  account: string,
  path: string,
  body?: Record<string, unknown>,
): Promise<Order> {
  await confirmAccount(client, account);
  try {
    const answer = await call(client, address(organizationId, path), {
      method: "POST",
      ...(body && {
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      }),
    });
    const order = readOrderOf(answer);
    if (!order) throw new ApiError(200);
    return order;
  } finally {
    await client.invalidateQueries({ queryKey: inventoryKey(organizationId) });
  }
}

/** Open an order, or record it as already done when the body has a day. */
export const openOrder = (
  client: QueryClient,
  organizationId: string,
  { account, body }: { account: string; body: Record<string, unknown> },
) => changed(client, organizationId, account, "orders", body);

/** Mark an open order as done, on the day of the body. */
export const completeOrder = (
  client: QueryClient,
  organizationId: string,
  {
    account,
    orderId,
    body,
  }: { account: string; orderId: string; body: Record<string, unknown> },
) =>
  changed(client, organizationId, account, `orders/${orderId}/complete`, body);

/** Cancel an open order. It takes no body. */
export const cancelOrder = (
  client: QueryClient,
  organizationId: string,
  { account, orderId }: { account: string; orderId: string },
) => changed(client, organizationId, account, `orders/${orderId}/cancel`);

/** The identifier comes from the address bar, so it is checked first. */
export function checklistQuery(organizationId: string, categoryId: string) {
  const id = categoryId.toLowerCase();
  return {
    queryKey: [...maintenanceKey(organizationId), "checklists", id],
    queryFn: async (asking: Asking) => {
      if (!UUID.test(id)) throw new ApiError(404);
      // None is an answer: the category has no checklist yet.
      return get(
        asking,
        address(organizationId, `checklists/${id}`),
        readChecklistOf,
      );
    },
  };
}

/**
 * The checklist of a category, replaced as a whole. The API answers with the
 * checklist; anything else, such as a proxy's page, does not show that it was
 * saved. Whatever happened, the checklists are read again.
 */
export async function saveChecklist(
  client: QueryClient,
  organizationId: string,
  {
    account,
    id,
    body,
  }: {
    account: string;
    /** The category the checklist is of. */
    id: string;
    body: Record<string, unknown>;
  },
): Promise<Checklist> {
  await confirmAccount(client, account);
  try {
    const saved = await call(
      client,
      address(organizationId, `checklists/${id}`),
      {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      },
    );
    const checklist = readChecklistOf(saved);
    if (!checklist) throw new ApiError(200);
    return checklist;
  } finally {
    await client.invalidateQueries({
      queryKey: [...maintenanceKey(organizationId), "checklists"],
    });
  }
}

/** The inspections of an asset, newest first, a page at a time. */
export const inspectionsQuery = (organizationId: string, assetId: string) => ({
  queryKey: [...maintenanceKey(organizationId), "inspections", assetId],
  initialPageParam: undefined as string | undefined,
  queryFn: ({ pageParam, ...asking }: PageAsking) => {
    const params = new URLSearchParams({ assetId });
    if (pageParam) params.set("cursor", pageParam);
    return get(
      asking,
      `${address(organizationId, "inspections")}?${params}`,
      readInspectionPage,
    );
  },
  getNextPageParam: ({ nextCursor }: { nextCursor: string | null }) =>
    nextCursor ?? undefined,
});

/**
 * The key of what records an inspection of an asset, so that one sent before
 * the screen was left and opened again is still known to be under way.
 */
export const inspectionKey = (organizationId: string, assetId: string) =>
  ["inspection", organizationId, assetId] as const;

/**
 * Record an inspection. The API answers with it; anything else does not show
 * that it was recorded. Whatever happened, what the server holds now is read
 * again before this returns: a critical failure changes the asset and opens an
 * order, and a doubtful answer says nothing of whether it was made.
 */
export async function recordInspection(
  client: QueryClient,
  organizationId: string,
  { account, body }: { account: string; body: Record<string, unknown> },
): Promise<Inspection> {
  await confirmAccount(client, account);
  try {
    const answer = await call(client, address(organizationId, "inspections"), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    const inspection = readInspectionOf(answer);
    if (!inspection) throw new ApiError(200);
    return inspection;
  } finally {
    await client.invalidateQueries({ queryKey: inventoryKey(organizationId) });
  }
}
