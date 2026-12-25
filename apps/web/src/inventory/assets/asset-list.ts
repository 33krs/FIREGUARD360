// What the list of assets is asked for: as the address says it, as the API takes
// it, and what the API answers. Pure, like the rest of what can be tested apart.
import { isRecord, listIn } from "../../api/answers.ts";
import { UUID } from "../identifier.ts";
import { isCalendarDay } from "./asset-decommission.ts";
import { isAsset, isContainer, type Asset, type Container } from "./asset.ts";

/** The states of the address, in Spanish like the rest of it, and the API's. */
const STATES = {
  operativo: "OPERATIVO",
  "en-mantencion": "EN_MANTENCION",
  "de-baja": "DE_BAJA",
} as const;

export type StateFilter = (typeof STATES)[keyof typeof STATES];

export interface AssetFilters {
  /** What the person typed, without what surrounds it. */
  search: string;
  /** Empty is every category. */
  categoryId: string;
  /** Empty is every place. */
  placeId: string;
  /** Empty is every state but DE_BAJA, which the API leaves out. */
  state: StateFilter | "";
  /** Days as `YYYY-MM-DD`, both included; empty is no limit. */
  acquiredFrom: string;
  acquiredTo: string;
  expiresFrom: string;
  expiresTo: string;
  /**
   * What is inside this cart. Only the page of a cart asks for it: the address
   * never does, and so it is not one of the filters a person sets.
   */
  containerId?: string;
}

/** The days of the address, and what the API calls them. */
const DAYS = {
  "adquirido-desde": "acquiredFrom",
  "adquirido-hasta": "acquiredTo",
  "vence-desde": "expiresFrom",
  "vence-hasta": "expiresTo",
} as const;

export type DayName = keyof typeof DAYS;

export const NO_FILTERS: AssetFilters = {
  search: "",
  categoryId: "",
  placeId: "",
  state: "",
  acquiredFrom: "",
  acquiredTo: "",
  expiresFrom: "",
  expiresTo: "",
};

const stateOf = (token: string | null) =>
  Object.hasOwn(STATES, token ?? "")
    ? STATES[token as keyof typeof STATES]
    : "";

const identifierOf = (text: string | null) => {
  const id = (text ?? "").toLowerCase();
  return UUID.test(id) ? id : "";
};

const dayOf = (text: string | null) =>
  text !== null && isCalendarDay(text) ? text : "";

/**
 * What an address asks for. What cannot be asked for is left out, rather than
 * sent to be refused: an address is typed, shared and kept by anyone.
 */
export function readFilters(params: URLSearchParams): AssetFilters {
  return {
    search: (params.get("buscar") ?? "").trim(),
    categoryId: identifierOf(params.get("categoria")),
    placeId: identifierOf(params.get("lugar")),
    state: stateOf(params.get("estado")),
    acquiredFrom: dayOf(params.get("adquirido-desde")),
    acquiredTo: dayOf(params.get("adquirido-hasta")),
    expiresFrom: dayOf(params.get("vence-desde")),
    expiresTo: dayOf(params.get("vence-hasta")),
  };
}

/** The address of a list, as short as it can be: only what is asked for. */
export function addressOf(filters: AssetFilters): URLSearchParams {
  const params = new URLSearchParams();
  const search = filters.search.trim();
  if (search) params.set("buscar", search);
  if (filters.categoryId) params.set("categoria", filters.categoryId);
  if (filters.placeId) params.set("lugar", filters.placeId);
  const state = Object.entries(STATES).find(
    ([, token]) => token === filters.state,
  );
  if (state) params.set("estado", state[0]);
  for (const [name, field] of Object.entries(DAYS))
    if (filters[field]) params.set(name, filters[field]);
  return params;
}

export const hasFilters = (filters: AssetFilters) =>
  addressOf(filters).toString() !== "";

/** What the API is asked, after the address of the list, for a page of it. */
export function listQuery(filters: AssetFilters, cursor?: string): string {
  const params = new URLSearchParams();
  const search = filters.search.trim();
  if (search) params.set("q", search);
  if (filters.categoryId) params.set("categoryId", filters.categoryId);
  if (filters.placeId) params.set("placeId", filters.placeId);
  if (filters.state) params.set("state", filters.state);
  if (filters.containerId) params.set("containerId", filters.containerId);
  for (const field of Object.values(DAYS))
    if (filters[field]) params.set(field, filters[field]);
  if (cursor) params.set("cursor", cursor);
  const query = params.toString();
  return query ? `?${query}` : "";
}

export interface AssetPage {
  assets: Asset[];
  /** The carts that hold some of them, to say where those are. */
  containers: Container[];
  /** Where the following page starts; null when this was the last. */
  nextCursor: string | null;
}

/** A page, when the answer is one. */
export function readAssetPage(body: unknown): AssetPage | undefined {
  if (!isRecord(body)) return undefined;
  const assets = listIn(body, "assets", isAsset);
  const containers = listIn(body, "containers", isContainer);
  const { nextCursor } = body;
  const cursor =
    nextCursor === null || (typeof nextCursor === "string" && nextCursor)
      ? nextCursor
      : undefined;
  return assets && containers && cursor !== undefined
    ? { assets, containers, nextCursor: cursor }
    : undefined;
}

// The API's rules for a search, repeated because its refusal does not say what
// was wrong: more than 100 characters or 8 different words, or characters the
// database cannot hold.
const MAX_LENGTH = 100;
const MAX_WORDS = 8;
const UNSEARCHABLE = /[\p{Cc}\p{Cs}]/u;

/** The accents and the case that a search does not tell apart. */
const folded = (text: string) =>
  text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/** What is wrong with a search, or nothing when the API would take it. */
export function searchProblem(search: string): string | undefined {
  const text = search.trim();
  if (Array.from(text).length > MAX_LENGTH) return "Use hasta 100 caracteres.";
  if (UNSEARCHABLE.test(text.replace(/\s+/g, " ")))
    return "Hay caracteres que no se pueden buscar.";
  const words = new Set(folded(text).split(/\s+/).filter(Boolean));
  return words.size > MAX_WORDS ? "Use hasta 8 palabras distintas." : undefined;
}

/** What is wrong with what is asked for, by what it is wrong with. */
export interface FilterProblems {
  search?: string;
  acquired?: string;
  expires?: string;
}

const REVERSED = "La fecha «desde» no puede ser posterior a la fecha «hasta».";

/** Empty when the API would take the filters. */
export function filterProblems(filters: AssetFilters): FilterProblems {
  const { acquiredFrom, acquiredTo, expiresFrom, expiresTo } = filters;
  const search = searchProblem(filters.search);
  return {
    ...(search && { search }),
    // Days written this way are in order as texts.
    ...(acquiredTo && acquiredFrom > acquiredTo && { acquired: REVERSED }),
    ...(expiresTo && expiresFrom > expiresTo && { expires: REVERSED }),
  };
}
