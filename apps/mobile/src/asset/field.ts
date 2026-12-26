// What the forms of handing over, taking back and inspecting read and send.
import {
  cartCategoryIds,
  holdsOthers,
  placeEntries,
  readAsset,
  readAssetPage,
  readCategories,
  readChecklistOf,
  readInspectionOf,
  readMovement,
  readPeople,
  readPlaces,
  type Asset,
  type Checklist,
  type Person,
  type PlaceEntry,
} from "@fireguard/shared";
import type { Ask, Send } from "../session/session.ts";
import { assertIds } from "./sheet.ts";

/** A safeguard, not a limit anyone is meant to reach: 50 assets a page. */
const MAX_CART_PAGES = 20;

/** The people who may receive material: the active ones. */
export async function loadPeople(
  ask: Ask,
  organizationId: string | undefined,
  assetId: string | undefined,
): Promise<Person[]> {
  // The asset is checked too: what is recorded is posted to its address.
  assertIds(organizationId, assetId);
  const people = await ask(
    `/organizations/${organizationId}/people`,
    readPeople,
  );
  return people.filter(({ active }) => active);
}

/** Where a returned asset may go, apart from staying where it was kept. */
export interface Destinations {
  places: PlaceEntry[];
  /** A cart is Material Mayor: it goes to a place, never inside a cart. */
  cartsAllowed: boolean;
  carts: Asset[];
}

export async function loadDestinations(
  ask: Ask,
  organizationId: string | undefined,
  assetId: string | undefined,
): Promise<Destinations> {
  assertIds(organizationId, assetId);
  const base = `/organizations/${organizationId}`;
  const [asset, categories, places] = await Promise.all([
    ask(`${base}/assets/${assetId}`, readAsset),
    ask(`${base}/categories`, readCategories),
    ask(`${base}/places`, readPlaces),
  ]);
  const cartsAllowed = !holdsOthers(
    categories.find(({ id }) => id === asset.categoryId),
  );
  const carts: Asset[] = [];
  for (const categoryId of cartsAllowed ? cartCategoryIds(categories) : []) {
    let next = `${base}/assets?categoryId=${categoryId}`;
    for (let read = 0; next && read < MAX_CART_PAGES; read += 1) {
      // One page after the other: each says where the next one begins.
      const page = await ask(next, readAssetPage);
      carts.push(...page.assets.filter(({ id }) => id !== asset.id));
      next = page.nextCursor
        ? `${base}/assets?categoryId=${categoryId}&cursor=${encodeURIComponent(page.nextCursor)}`
        : "";
    }
  }
  return { places: placeEntries(places), cartsAllowed, carts };
}

/** The checklist an inspection of the asset goes through; some have none. */
export async function loadChecklist(
  ask: Ask,
  organizationId: string | undefined,
  assetId: string | undefined,
): Promise<Checklist | null> {
  assertIds(organizationId, assetId);
  const base = `/organizations/${organizationId}`;
  const asset = await ask(`${base}/assets/${assetId}`, readAsset);
  return ask(
    `${base}/maintenance/checklists/${asset.categoryId}`,
    readChecklistOf,
  );
}

export const recordMovement = (
  send: Send,
  organizationId: string,
  assetId: string,
  body: object,
) =>
  send(
    `/organizations/${organizationId}/assets/${assetId}/movements`,
    body,
    readMovement,
  );

export const recordInspection = (
  send: Send,
  organizationId: string,
  body: object,
) =>
  send(
    `/organizations/${organizationId}/maintenance/inspections`,
    body,
    readInspectionOf,
  );

const TYPED_DAY = /^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/;

/**
 * A day typed as the app writes it, day-month-year, as the API takes it.
 * `partial` tells something typed that is not a whole day from nothing typed.
 */
export function typedDay(text: string): { day: string; partial: boolean } {
  const written = text.trim();
  const parts = TYPED_DAY.exec(written);
  if (!parts) return { day: "", partial: written !== "" };
  const [, day, month, year] = parts;
  return {
    day: `${year}-${month.padStart(2, "0")}-${day.padStart(2, "0")}`,
    partial: false,
  };
}
