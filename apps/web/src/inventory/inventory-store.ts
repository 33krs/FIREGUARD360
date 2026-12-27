// The one place that reads and changes the inventory. Every query is keyed by
// its organization, except looking up a scanned code, which is how the
// organization is learned. What is not session is dropped with the account (see
// session-store). A change puts nothing in a cache: what is shown is read again,
// so an answer that arrives late cannot show one account's data to another.
import type { QueryClient } from "@tanstack/react-query";
import { hasStrings, isRecord } from "../api/answers.ts";
import { ApiError, request } from "../api/http.ts";
import { SESSION_KEY, confirmAccount } from "../session/session-store.ts";
import { readAsset, type Asset } from "./assets/asset.ts";
import type { LabelSelection, LabelSize } from "./assets/labels.ts";
import { readPhoto, readPhotos } from "./assets/photo.ts";
import {
  NO_FILTERS,
  listQuery,
  readAssetPage,
  type AssetFilters,
} from "./assets/asset-list.ts";
import { readCategories } from "./categories/category.ts";
import { UUID } from "./identifier.ts";
import {
  XLSX_TYPE,
  SheetUnreadable,
  readImported,
  readRefusal,
  readReview,
  type ImportSummary,
  type SheetReview,
} from "./imports/sheet.ts";
import { readDiscrepancies } from "./discrepancies/discrepancy.ts";
import { isRefused, type Collection } from "./messages.ts";
import {
  readHistory,
  readHoldings,
  readMovement,
  type Movement,
} from "./movements/movement.ts";
import { readMembers } from "./people/member.ts";
import { readPeople } from "./people/person.ts";
import { readPlaces } from "./places/place.ts";
import { QR_TOKEN } from "./qr-token.ts";

export const inventoryKey = (organizationId: string) =>
  ["inventory", organizationId] as const;

/**
 * The key of what ends an asset (its baja or its deletion), so that one sent
 * before the screen was left and opened again is still known to be under way.
 */
export const assetEndKey = (organizationId: string, assetId: string) =>
  ["asset-end", organizationId, assetId] as const;

const address = (
  organizationId: string,
  collection:
    Collection | "discrepancies" | "exports" | "imports" | "labels" | "members",
  id?: string,
) => {
  const list = `/api/v1/organizations/${organizationId}/${collection}`;
  return id ? `${list}/${id}` : list;
};

/** What a refusal says, once the session was asked again if it may matter. */
async function refused(client: QueryClient, status: number, body: unknown) {
  // The session may have ended, or the role or the membership changed. Ask, so
  // that what is shown next agrees with it.
  if (status === 403 || status === 404)
    await client.invalidateQueries({ queryKey: SESSION_KEY });
  const reason = isRecord(body) ? body.message : undefined;
  return new ApiError(status, typeof reason === "string" ? reason : undefined);
}

/** The body of a successful answer; anything else is an `ApiError`. */
export async function call(
  client: QueryClient,
  path: string,
  init: RequestInit,
  limitMs?: number,
  /** What a refusal says beyond its status, for who knows how to read it. */
  told?: (status: number, body: unknown) => ApiError | undefined,
) {
  const response = await request(path, init, limitMs);
  const body: unknown = await response.json().catch(() => undefined);
  if (response.ok) return body;
  const refusal = await refused(client, response.status, body);
  throw told?.(response.status, body) ?? refusal;
}

/**
 * A file the API made, when it is of that type; anything else is an
 * `ApiError`, with what the refusal says.
 */
async function madeFile(
  client: QueryClient,
  path: string,
  init: RequestInit,
  type: string,
  limitMs?: number,
): Promise<Blob> {
  const response = await request(path, init, limitMs);
  if (!response.ok) {
    const body: unknown = await response.json().catch(() => undefined);
    throw await refused(client, response.status, body);
  }
  const given = response.headers.get("content-type") ?? "";
  // Anything else, such as a proxy's page, is no document.
  if (!given.startsWith(type)) throw new ApiError(200);
  return response.blob().catch(() => {
    throw new ApiError(null);
  });
}

/** What a query is given: its client, and the signal that it is not wanted. */
export interface Asking {
  client: QueryClient;
  signal: AbortSignal;
}

export async function get<Data>(
  { client, signal }: Asking,
  path: string,
  read: (body: unknown) => Data | undefined,
): Promise<Data> {
  const data = read(await call(client, path, { signal }));
  // A success that cannot be understood.
  if (data === undefined) throw new ApiError(200);
  return data;
}

/** What a page of a list is given besides: where the page starts. */
interface PageAsking extends Asking {
  /** The cursor the previous page ended with; none for the first page. */
  pageParam: string | undefined;
}

/**
 * The assets that match the filters, a page at a time: each page says where the
 * next begins. "list" can not be the identifier of an asset, so the pages of
 * one list never mix with an asset read apart.
 */
export const assetListQuery = (
  organizationId: string,
  filters: AssetFilters,
) => ({
  queryKey: [...inventoryKey(organizationId), "assets", "list", filters],
  initialPageParam: undefined as string | undefined,
  queryFn: ({ pageParam, ...asking }: PageAsking) =>
    get(
      asking,
      `${address(organizationId, "assets")}${listQuery(filters, pageParam)}`,
      readAssetPage,
    ),
  getNextPageParam: ({ nextCursor }: { nextCursor: string | null }) =>
    nextCursor ?? undefined,
});

/** A safeguard, not a limit anyone is meant to reach: 50 assets a page. */
const MAX_CART_PAGES = 20;

/**
 * The assets that may hold others: those of the categories of Material Mayor
 * that were not given a baja (the API leaves those out), every page of them,
 * for a form to choose among. One list is asked for each category, as the API
 * filters by one.
 */
export const cartsQuery = (organizationId: string, categoryIds: string[]) => ({
  queryKey: [...inventoryKey(organizationId), "assets", "carts", categoryIds],
  queryFn: async (asking: Asking) => {
    const carts: Asset[] = [];
    for (const categoryId of categoryIds) {
      let cursor: string | undefined;
      for (let read = 0; read < MAX_CART_PAGES; read += 1) {
        const query = listQuery({ ...NO_FILTERS, categoryId }, cursor);
        // One page after the other: each says where the next one begins.
        const page = await get(
          asking,
          `${address(organizationId, "assets")}${query}`,
          readAssetPage,
        );
        carts.push(...page.assets);
        if (!page.nextCursor) break;
        cursor = page.nextCursor;
      }
    }
    return carts;
  },
});

/**
 * The key of what records a movement of an asset, so that one sent before the
 * screen was left and opened again is still known to be under way.
 */
export const movementKey = (organizationId: string, assetId: string) =>
  ["movement", organizationId, assetId] as const;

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

export const peopleQuery = (organizationId: string) => ({
  queryKey: [...inventoryKey(organizationId), "people"],
  queryFn: (asking: Asking) =>
    get(asking, address(organizationId, "people"), readPeople),
});

/** Only an administrator may read them: see `canLinkMembers`. */
export const membersQuery = (organizationId: string) => ({
  queryKey: [...inventoryKey(organizationId), "members"],
  queryFn: (asking: Asking) =>
    get(asking, address(organizationId, "members"), readMembers),
});

interface Scan {
  organizationId: string;
  assetId: string;
}

const readScan = (body: unknown) =>
  hasStrings(body, "organizationId", "assetId") ? (body as Scan) : undefined;

/** Where a scanned code leads. */
export const qrQuery = (token: string) => ({
  queryKey: ["qr", token],
  // Nothing is kept: a code replaced since must not open from memory.
  gcTime: 0,
  queryFn: async (asking: Asking) => {
    // The token comes from the address bar, so it is checked first.
    if (!QR_TOKEN.test(token)) throw new ApiError(404);
    return get(asking, `/api/v1/qr/${token}`, readScan);
  },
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

/**
 * The end of an asset, for good: retired with its day and reason. The API
 * answers with the asset, retired; anything else does not show it was.
 */
export async function decommissionAsset(
  client: QueryClient,
  organizationId: string,
  {
    account,
    assetId,
    body,
  }: { account: string; assetId: string; body: Record<string, unknown> },
): Promise<Asset> {
  await confirmAccount(client, account);
  const saved = await call(
    client,
    `${address(organizationId, "assets", assetId)}/decommission`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    },
  );
  const asset = readAsset(saved);
  if (asset?.state !== "DE_BAJA" || typeof asset.decommissionedOn !== "string")
    throw new ApiError(200);
  return asset;
}

/**
 * Who holds an asset and every movement it had, newest first. Held apart from
 * the asset: it changes with each movement, which reads it again.
 */
export function movementsQuery(organizationId: string, assetId: string) {
  const id = assetId.toLowerCase();
  return {
    queryKey: [...inventoryKey(organizationId), "movements", id],
    queryFn: async (asking: Asking) => {
      if (!UUID.test(id)) throw new ApiError(404);
      return get(
        asking,
        `${address(organizationId, "assets", id)}/movements`,
        readHistory,
      );
    },
  };
}

/** Erases a person's name and RUT, for good. */
export async function erasePerson(
  client: QueryClient,
  organizationId: string,
  { account, personId }: { account: string; personId: string },
): Promise<void> {
  await confirmAccount(client, account);
  const answer = await call(
    client,
    `${address(organizationId, "people", personId)}/erasure`,
    { method: "POST" },
  );
  // Anything else, such as a proxy's page, does not show that it was erased.
  if (
    !isRecord(answer) ||
    !isRecord(answer.person) ||
    answer.person.rut !== null
  )
    throw new ApiError(200);
}

/** What a person holds now: the assets assigned to them. */
export function holdingsQuery(organizationId: string, personId: string) {
  const id = personId.toLowerCase();
  return {
    queryKey: [...inventoryKey(organizationId), "holdings", id],
    queryFn: async (asking: Asking) => {
      if (!UUID.test(id)) throw new ApiError(404);
      return get(
        asking,
        `${address(organizationId, "people", id)}/holdings`,
        readHoldings,
      );
    },
  };
}

/**
 * An assignment, a return or a transfer of an asset, under the operation its
 * body names, so that sending it again records it once. The API answers with
 * the movement, new or already recorded; anything else, such as a proxy's
 * page, does not show that it was. Whatever the answer, what is shown is read
 * again: the asset, its movements and the holdings of the person, so that a
 * refusal, or an answer that never came, shows what the server holds now.
 */
export async function recordMovement(
  client: QueryClient,
  organizationId: string,
  {
    account,
    assetId,
    body,
  }: { account: string; assetId: string; body: Record<string, unknown> },
): Promise<Movement> {
  await confirmAccount(client, account);
  try {
    const saved = await call(
      client,
      `${address(organizationId, "assets", assetId)}/movements`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      },
    );
    const movement = readMovement(saved);
    if (!movement) throw new ApiError(200);
    return movement;
  } finally {
    await client.invalidateQueries({ queryKey: inventoryKey(organizationId) });
  }
}

/** What was done without signal, could not be applied and is not reviewed. */
export const discrepanciesQuery = (organizationId: string) => ({
  queryKey: [...inventoryKey(organizationId), "discrepancies"],
  queryFn: (asking: Asking) =>
    get(asking, address(organizationId, "discrepancies"), readDiscrepancies),
});

/** Marks one of them as reviewed, which records nothing else. */
export async function reviewDiscrepancy(
  client: QueryClient,
  organizationId: string,
  { account, id }: { account: string; id: string },
): Promise<void> {
  await confirmAccount(client, account);
  const answer = await call(
    client,
    `${address(organizationId, "discrepancies", id)}/closure`,
    { method: "POST" },
  );
  // Anything else, such as a proxy's page, does not show that it was marked.
  if (!isRecord(answer) || answer.reviewed !== true) throw new ApiError(200);
}

/** An asset registered by mistake, taken out of every list. */
export async function deleteAsset(
  client: QueryClient,
  organizationId: string,
  { account, assetId }: { account: string; assetId: string },
): Promise<void> {
  await confirmAccount(client, account);
  const answer = await call(
    client,
    address(organizationId, "assets", assetId),
    { method: "DELETE" },
  );
  if (!isRecord(answer) || answer.deleted !== true) throw new ApiError(200);
}

/**
 * A new code for an asset's QR: the old one stops working at once. Unless it
 * was refused, the code held is dropped, so that it is drawn again only once
 * the asset is read again.
 */
export async function regenerateQr(
  client: QueryClient,
  organizationId: string,
  { account, assetId }: { account: string; assetId: string },
): Promise<void> {
  await confirmAccount(client, account);
  const { queryKey } = assetQuery(organizationId, assetId);
  const drop = async () => {
    // A read still on its way may carry the old code.
    await client.cancelQueries({ queryKey });
    client.setQueryData<Asset>(
      queryKey,
      (held) => held && { ...held, qrToken: undefined },
    );
  };
  try {
    const path = `${address(organizationId, "assets", assetId)}/qr`;
    const saved = await call(client, path, { method: "POST" });
    // Anything else, such as a proxy's page, does not show it was made.
    if (!readAsset(saved)?.qrToken) throw new ApiError(200);
  } catch (error) {
    if (!isRefused(error)) await drop();
    throw error;
  }
  await drop();
}

const photosAddress = (organizationId: string, assetId: string) =>
  `${address(organizationId, "assets", assetId)}/photos`;

/**
 * The photos of an asset. Their addresses stop working in minutes, so nothing
 * is kept once the screen is left.
 */
export const photosQuery = (organizationId: string, assetId: string) => ({
  queryKey: [...inventoryKey(organizationId), "photos", assetId],
  gcTime: 0,
  queryFn: (asking: Asking) =>
    get(asking, photosAddress(organizationId, assetId), readPhotos),
});

/**
 * A file on a slow connection, such as a photo of 10 MB: as long as the API
 * waits for it.
 */
const UPLOAD_MS = 5 * 60_000;

interface AssetChange {
  /** Whose screen it was asked on. */
  account: string;
  assetId: string;
}

export async function addPhoto(
  client: QueryClient,
  organizationId: string,
  { account, assetId, file }: AssetChange & { file: Blob },
): Promise<void> {
  await confirmAccount(client, account);
  // The browser writes the content type, with the boundary of the form.
  const body = new FormData();
  body.append("photo", file);
  const answer = await call(
    client,
    photosAddress(organizationId, assetId),
    { method: "POST", body },
    UPLOAD_MS,
  );
  if (!readPhoto(answer)) throw new ApiError(200);
}

export async function chooseMainPhoto(
  client: QueryClient,
  organizationId: string,
  { account, assetId, photoId }: AssetChange & { photoId: string },
): Promise<void> {
  await confirmAccount(client, account);
  const path = `${photosAddress(organizationId, assetId)}/${photoId}/main`;
  const answer = await call(client, path, { method: "POST" });
  if (!readPhoto(answer)?.main) throw new ApiError(200);
}

export async function removePhoto(
  client: QueryClient,
  organizationId: string,
  { account, assetId, photoId }: AssetChange & { photoId: string },
): Promise<void> {
  await confirmAccount(client, account);
  const path = `${photosAddress(organizationId, assetId)}/${photoId}`;
  const answer = await call(client, path, { method: "DELETE" });
  if (!isRecord(answer) || answer.deleted !== true) throw new ApiError(200);
}

/** A sheet of 500 labels takes seconds; the API gives up at a minute. */
const LABELS_MS = 90_000;

/** How long any other document may take: more than a read. */
const DOCUMENT_MS = 90_000;

/**
 * The PDF with the labels of the selection. Nothing changes on the server; it
 * is a POST because the document carries the QR tokens.
 */
export async function makeLabels(
  client: QueryClient,
  organizationId: string,
  {
    account,
    size,
    selection,
  }: { account: string; size: LabelSize; selection: LabelSelection },
): Promise<Blob> {
  await confirmAccount(client, account);
  return madeFile(
    client,
    address(organizationId, "labels"),
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ size, ...selection }),
    },
    "application/pdf",
    LABELS_MS,
  );
}

/** The workbook with the headers of an import and no rows. */
export async function fetchTemplate(
  client: QueryClient,
  organizationId: string,
  { account }: { account: string },
): Promise<Blob> {
  await confirmAccount(client, account);
  return madeFile(
    client,
    address(organizationId, "imports", "template"),
    {},
    XLSX_TYPE,
  );
}

/** Everything recorded of an asset. */
export async function fetchAssetHistory(
  client: QueryClient,
  organizationId: string,
  { account, assetId }: { account: string; assetId: string },
): Promise<Blob> {
  await confirmAccount(client, account);
  return madeFile(
    client,
    `${address(organizationId, "assets", assetId)}/history`,
    {},
    "application/pdf",
    DOCUMENT_MS,
  );
}

/** The sheet of what a person holds now, to be signed. */
export async function fetchPersonSheet(
  client: QueryClient,
  organizationId: string,
  { account, personId }: { account: string; personId: string },
): Promise<Blob> {
  await confirmAccount(client, account);
  return madeFile(
    client,
    `${address(organizationId, "people", personId)}/holdings/sheet`,
    {},
    "application/pdf",
    DOCUMENT_MS,
  );
}

/** The workbook with every asset of the filters, not only a page of them. */
export async function fetchInventory(
  client: QueryClient,
  organizationId: string,
  { account, filters }: { account: string; filters: AssetFilters },
): Promise<Blob> {
  await confirmAccount(client, account);
  return madeFile(
    client,
    `${address(organizationId, "exports", "inventory")}${listQuery(filters)}`,
    {},
    XLSX_TYPE,
    DOCUMENT_MS,
  );
}

interface ChosenSheet {
  /** Whose screen it was asked on. */
  account: string;
  file: Blob;
}

/**
 * Sends the chosen file in the field `file`, and nothing else. It is read
 * first: a browser cannot read a file changed since it was chosen, and then
 * nothing is sent, instead of a request that gets no answer.
 */
async function sendSheet(
  client: QueryClient,
  path: string,
  { account, file }: ChosenSheet,
) {
  const bytes = await file.arrayBuffer().catch(() => {
    throw new SheetUnreadable();
  });
  await confirmAccount(client, account);
  const body = new FormData();
  body.append("file", new Blob([bytes]));
  return call(client, path, { method: "POST", body }, UPLOAD_MS, readRefusal);
}

/** What an import of the file would do, or why it cannot. Nothing is written. */
export async function reviewSheet(
  client: QueryClient,
  organizationId: string,
  chosen: ChosenSheet,
): Promise<SheetReview> {
  const path = address(organizationId, "imports", "review");
  const review = readReview(await sendSheet(client, path, chosen));
  if (!review) throw new ApiError(200);
  return review;
}

/**
 * Creates everything the file asks for, or nothing. Whatever the answer, what
 * is shown is read again: a lost answer may hide that it was done.
 */
export async function importSheet(
  client: QueryClient,
  organizationId: string,
  chosen: ChosenSheet,
): Promise<ImportSummary> {
  try {
    const path = address(organizationId, "imports");
    const summary = readImported(await sendSheet(client, path, chosen));
    if (!summary) throw new ApiError(200);
    return summary;
  } finally {
    await client.invalidateQueries({ queryKey: inventoryKey(organizationId) });
  }
}
