// What the forms of handing over, taking back and inspecting read and send.
import {
  cartCategoryIds,
  holdsOthers,
  placeEntries,
  readAsset,
  readAssetPage,
  readCategories,
  readChecklistOf,
  readPeople,
  readPlaces,
  type Asset,
  type Checklist,
  type Person,
  type PlaceEntry,
} from "@fireguard/shared";
import type { NewAction } from "../offline/queue.ts";
import type { Outcome } from "../offline/sender.ts";
import type { Ask } from "../session/session.ts";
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

/** Records what a form asks, now or when there is signal. */
export type Keep = (action: NewAction) => Promise<Outcome>;

/** What a form asks of an asset, with the operation it is asked under. */
type Asked = Record<string, unknown>;

export const recordMovement = (
  keep: Keep,
  organizationId: string,
  assetId: string,
  body: Asked,
) =>
  keep({
    operationId: String(body.operationId),
    organizationId,
    assetId,
    kind: body.kind === "return" ? "return" : "assignment",
    body,
  });

export function recordInspection(
  keep: Keep,
  organizationId: string,
  assetId: string,
  body: Asked,
  { items }: Checklist,
) {
  const results = body.results as { answer: string }[];
  return keep({
    operationId: String(body.operationId),
    organizationId,
    assetId,
    kind: "inspection",
    body,
    // Kept for when it is sent late: the checklist may have changed by then.
    items: items.map(({ text }) => text),
    failed: results.some(
      ({ answer }, index) => answer === "NO_CUMPLE" && items[index]?.critical,
    ),
  });
}

/** The names behind the ids of what was asked, as far as they can be read. */
export async function loadNames(
  ask: Ask,
  actions: Pick<NewAction, "organizationId" | "body">[],
): Promise<Record<string, string>> {
  type Named = [string, string][];
  // By address, so that each is read once.
  const reads = new Map<string, () => Promise<Named>>();
  for (const { organizationId, body } of actions) {
    const organization = `/organizations/${organizationId}`;
    if (typeof body.personId === "string") {
      const path = `${organization}/people`;
      reads.set(path, async () =>
        (await ask(path, readPeople)).map(({ id, name }) => [id, name]),
      );
    }
    if (typeof body.placeId === "string") {
      const path = `${organization}/places`;
      reads.set(path, async () =>
        placeEntries(await ask(path, readPlaces)).map(({ id, path }) => [
          id,
          path,
        ]),
      );
    }
    if (typeof body.containerId === "string") {
      const path = `${organization}/assets/${body.containerId}`;
      reads.set(path, async () => {
        const { id, code, name } = await ask(path, readAsset);
        return [[id, `${code} ${name}`]];
      });
    }
  }
  // What cannot be read goes unnamed; the rest is still told.
  const found = await Promise.all(
    [...reads.values()].map((read) => read().catch((): Named => [])),
  );
  return Object.fromEntries(found.flat());
}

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
