// The one place that reads and changes the inventory. Every query is keyed by
// its organization, and what is not session is dropped with the account (see
// session-store). A change puts nothing in a cache: what is shown is read again,
// so an answer that arrives late cannot show one account's data to another.
import type { QueryClient } from "@tanstack/react-query";
import { isRecord } from "../api/answers.ts";
import { ApiError, request } from "../api/http.ts";
import { SESSION_KEY, confirmAccount } from "../session/session-store.ts";
import { readAsset, readAssets } from "./assets/asset.ts";
import { readCategories } from "./categories/category.ts";
import type { Collection } from "./messages.ts";
import { readPlaces } from "./places/place.ts";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export const inventoryKey = (organizationId: string) =>
  ["inventory", organizationId] as const;

const address = (
  organizationId: string,
  collection: Collection,
  id?: string,
) => {
  const list = `/api/v1/organizations/${organizationId}/${collection}`;
  return id ? `${list}/${id}` : list;
};

/** The body of a successful answer; anything else is an `ApiError`. */
async function call(client: QueryClient, path: string, init: RequestInit) {
  const response = await request(path, init);
  const body: unknown = await response.json().catch(() => undefined);
  if (response.ok) return body;
  // The session may have ended, or the role or the membership changed. Ask, so
  // that what is shown next agrees with it.
  if (response.status === 403 || response.status === 404)
    await client.invalidateQueries({ queryKey: SESSION_KEY });
  const reason = isRecord(body) ? body.message : undefined;
  throw new ApiError(
    response.status,
    typeof reason === "string" ? reason : undefined,
  );
}

/** What a query is given: its client, and the signal that it is not wanted. */
interface Asking {
  client: QueryClient;
  signal: AbortSignal;
}

async function get<Data>(
  { client, signal }: Asking,
  path: string,
  read: (body: unknown) => Data | undefined,
): Promise<Data> {
  const data = read(await call(client, path, { signal }));
  // A success that cannot be understood.
  if (data === undefined) throw new ApiError(200);
  return data;
}

export const assetsQuery = (organizationId: string) => ({
  queryKey: [...inventoryKey(organizationId), "assets"],
  queryFn: (asking: Asking) =>
    get(asking, address(organizationId, "assets"), readAssets),
});

/** The identifier comes from the address bar, so it is checked first. */
export function assetQuery(organizationId: string, assetId: string) {
  const id = assetId.toLowerCase();
  return {
    queryKey: [...inventoryKey(organizationId), "assets", id],
    queryFn: async (asking: Asking) => {
      if (!UUID.test(id)) throw new ApiError(404);
      return get(asking, address(organizationId, "assets", id), readAsset);
    },
  };
}

export const categoriesQuery = (organizationId: string) => ({
  queryKey: [...inventoryKey(organizationId), "categories"],
  queryFn: (asking: Asking) =>
    get(asking, address(organizationId, "categories"), readCategories),
});

export const placesQuery = (organizationId: string) => ({
  queryKey: [...inventoryKey(organizationId), "places"],
  queryFn: (asking: Asking) =>
    get(asking, address(organizationId, "places"), readPlaces),
});

export interface Change {
  /** Whose screen it was typed on. */
  account: string;
  collection: Collection;
  /** The record to change; left out to create one. */
  id?: string;
  body: Record<string, unknown>;
}

export async function saveRecord(
  client: QueryClient,
  organizationId: string,
  { account, collection, id, body }: Change,
) {
  await confirmAccount(client, account);
  const saved = await call(client, address(organizationId, collection, id), {
    method: id ? "PATCH" : "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  // The API answers a change with the record. Anything else, such as a proxy's
  // page, does not show that the change was made.
  if (!isRecord(saved)) throw new ApiError(200);
  return saved;
}
