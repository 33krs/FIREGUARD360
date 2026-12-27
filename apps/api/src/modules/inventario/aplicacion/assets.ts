import type {
  AssetState,
  PrismaClient,
} from "../../../generated/prisma/client";
import { recordAudit, recordAudits, type AuditEntry } from "../../auditoria";
import {
  hasOpenWorkOrder,
  hasInspections,
  hasWorkOrders,
  openOrderForNewAsset,
} from "../../mantenciones";
import {
  assertPlaceExists,
  assertStillManagesInventory,
  lockOrganization,
  placePaths,
} from "../../organizaciones";
import { systemClock, type Clock } from "../../../common/clock";
import {
  canonicalOrganizationId as canonicalUuid,
  inOrganization,
  WAIT_LIMITS,
  type OrganizationTransaction,
} from "../../../common/organization-scope";
import {
  amountsAgree,
  assetCodeKey,
  assetValues,
  calendarDate,
  type AssetValues,
} from "../dominio/asset";
import {
  allowsDecommissionOn,
  readDecommission,
} from "../dominio/asset-decommission";
import {
  assetSearchKey,
  decodeCursor,
  encodeCursor,
  escapeLike,
  LISTABLE_STATES,
  searchWords,
} from "../dominio/asset-list";
import { canHold, isCartGroup, isContainable } from "../dominio/cart";
import { issueQrToken } from "../dominio/qr-token";
import { CategoryNotFound } from "./categories";

/** A value cannot be stored, one is missing, or they do not agree. */
export class InvalidAsset extends Error {}

/** The organization has no asset with that identifier, or it was deleted. */
export class AssetNotFound extends Error {}

/** Another asset of the organization, not deleted, has that code. */
export class AssetCodeTaken extends Error {
  constructor() {
    super("An asset with that code already exists");
  }
}

/** The asset is DE_BAJA, which is for good: it is not changed any more. */
export class AssetDecommissioned extends Error {
  /** Says what was asked for, which differs between the routes. */
  constructor(message: string) {
    super(message);
  }
}

/** The cart named is not an asset of the organization, or was deleted. */
export class ContainerNotFound extends Error {}

/** The asset named cannot hold others: see `assertCanBeInside`. */
export class NotACart extends Error {
  constructor() {
    super(
      "The asset cannot hold others: a cart is a Material Mayor asset in a place, not retired nor deleted",
    );
  }
}

/** Material Mayor is not put inside a cart. */
export class NotContainable extends Error {
  constructor() {
    super("An asset of Material Mayor cannot be inside a cart");
  }
}

/** A cart with contents is kept as it is until it is emptied. */
export class CartHasContents extends Error {
  /** Says what was asked for, which differs between the routes. */
  constructor(message: string) {
    super(message);
  }
}

/** Someone holds the asset: what it would become waits until it is returned. */
export class AssetAssigned extends Error {
  /** Says what was asked for, which differs between the routes. */
  constructor(message: string) {
    super(message);
  }
}

/** An asset with movements stays in the history: it is not a mistake. */
export class AssetHasMovements extends Error {
  constructor() {
    super("An asset with movements cannot be deleted: it stays in the history");
  }
}

/** An asset with inspections stays in the history: it is not a mistake. */
export class AssetHasInspections extends Error {
  constructor() {
    super(
      "An asset with inspections cannot be deleted: it stays in the history",
    );
  }
}

/** An asset with work orders stays in the history: it is not a mistake. */
export class AssetHasWorkOrders extends Error {
  constructor() {
    super(
      "An asset with work orders cannot be deleted: it stays in the history",
    );
  }
}

/** The asset is in maintenance for an order that is still to be closed. */
export class AssetHasOpenWorkOrder extends Error {
  constructor() {
    super(
      "An asset with an open work order cannot be decommissioned until it is closed",
    );
  }
}

// Read committed: each check made after the lock must see what the previous
// holder committed. The limits let a burst of changes wait for it.
const options = { isolationLevel: "ReadCommitted" as const, ...WAIT_LIMITS };

/** How many assets a page of the list holds. */
const LISTED = 50;

const SELECT = {
  id: true,
  code: true,
  name: true,
  categoryId: true,
  placeId: true,
  containerId: true,
  state: true,
  brand: true,
  model: true,
  serialNumber: true,
  acquisitionDate: true,
  expiryDate: true,
  cost: true,
  usefulLifeMonths: true,
  residualValue: true,
  decommissionedOn: true,
  decommissionReason: true,
} as const;

/** The list also needs the moment each asset was registered, to go on from it. */
const SELECT_LISTED = { ...SELECT, createdAt: true } as const;

/**
 * One asset read by itself also has the token of its QR. It is no part of the
 * record, so neither the list nor the audit has it.
 */
const SELECT_WITH_TOKEN = { ...SELECT, qrToken: true } as const;

/** What an asset records, as the API answers it and the audit keeps it. */
type AssetRecord = Omit<AssetValues, "state"> & {
  categoryId: string;
  /** Where it is, or null when it is inside a cart: one of the two. */
  placeId: string | null;
  /** The cart it is inside, which gives it its place. */
  containerId: string | null;
  state: AssetState;
};

type Row = Omit<
  AssetRecord,
  "acquisitionDate" | "expiryDate" | "cost" | "residualValue"
> & {
  id: string;
  acquisitionDate: Date | null;
  expiryDate: Date | null;
  cost: bigint | null;
  residualValue: bigint;
  decommissionedOn?: Date | null;
  decommissionReason?: string | null;
};

const day = (date: Date | null) => date && date.toISOString().slice(0, 10);

const date = (day: string | null) => day && new Date(`${day}T00:00:00.000Z`);

function toRecord(row: Row): AssetRecord {
  return {
    code: row.code,
    name: row.name,
    categoryId: row.categoryId,
    placeId: row.placeId,
    containerId: row.containerId,
    state: row.state,
    brand: row.brand,
    model: row.model,
    serialNumber: row.serialNumber,
    acquisitionDate: day(row.acquisitionDate),
    expiryDate: day(row.expiryDate),
    // The database keeps both within what a number holds exactly.
    cost: row.cost === null ? null : Number(row.cost),
    usefulLifeMonths: row.usefulLifeMonths,
    residualValue: Number(row.residualValue),
  };
}

function toColumns(record: AssetRecord) {
  return {
    ...record,
    codeKey: assetCodeKey(record.code),
    searchKey: assetSearchKey(record),
    acquisitionDate: date(record.acquisitionDate),
    expiryDate: date(record.expiryDate),
    cost: record.cost === null ? null : BigInt(record.cost),
    residualValue: BigInt(record.residualValue),
  };
}

const view = (row: Row) => ({
  id: row.id,
  ...toRecord(row),
  // Only an asset that was retired has them, and they come last.
  ...(row.state === "DE_BAJA" && {
    decommissionedOn: day(row.decommissionedOn ?? null),
    decommissionReason: row.decommissionReason ?? null,
  }),
});

const viewWithToken = (row: Row & { qrToken: string }) => ({
  ...view(row),
  qrToken: row.qrToken,
});

/** A category or a place is named by its identifier. */
function identifier(sent: unknown): string | undefined {
  if (sent === undefined) return undefined;
  const id = canonicalUuid(sent);
  if (!id) throw new InvalidAsset();
  return id;
}

/** A place or a cart, which can also be said to be none. */
const location = (sent: unknown) => (sent === null ? null : identifier(sent));

/** The fields sent, as stored. */
function validChanges(
  sent: Readonly<Record<string, unknown>>,
): Partial<AssetRecord> {
  const values = assetValues(sent);
  if (!values) throw new InvalidAsset();
  const categoryId = identifier(sent.categoryId);
  const placeId = location(sent.placeId);
  const containerId = location(sent.containerId);
  return {
    ...values,
    ...(categoryId && { categoryId }),
    ...(placeId !== undefined && { placeId }),
    ...(containerId !== undefined && { containerId }),
  };
}

function assertConsistent({
  cost,
  residualValue,
  placeId,
  containerId,
}: AssetRecord): void {
  if (!amountsAgree(cost, residualValue)) throw new InvalidAsset();
  // In a place or inside a cart, never both and never neither.
  if ((placeId === null) === (containerId === null)) throw new InvalidAsset();
}

/** A new asset: what is required must be sent, the rest starts empty. */
function newRecord(sent: Readonly<Record<string, unknown>>): AssetRecord {
  const {
    code,
    name,
    categoryId,
    placeId = null,
    containerId = null,
    state,
    ...rest
  } = validChanges(sent);
  if (!code || !name || !categoryId || !state) throw new InvalidAsset();
  const record: AssetRecord = {
    code,
    name,
    categoryId,
    placeId,
    containerId,
    state,
    brand: null,
    model: null,
    serialNumber: null,
    acquisitionDate: null,
    expiryDate: null,
    cost: null,
    usefulLifeMonths: null,
    residualValue: 0,
    ...rest,
  };
  assertConsistent(record);
  return record;
}

/** Refuse a category that is not of the organization. */
async function assertCategoryExists(
  tx: Pick<OrganizationTransaction, "category">,
  organizationId: string,
  categoryId: string,
): Promise<void> {
  const category = await tx.category.findFirst({
    where: { id: categoryId, organizationId },
    select: { id: true },
  });
  if (!category) throw new CategoryNotFound();
}

async function groupOf(
  tx: Pick<OrganizationTransaction, "category">,
  organizationId: string,
  categoryId: string,
) {
  const category = await tx.category.findFirst({
    where: { id: categoryId, organizationId },
    select: { group: true },
  });
  return category?.group;
}

/**
 * Refuse a cart that cannot hold an asset of that category (`dominio/cart`).
 * Call with the organization locked, so that no change comes between.
 */
async function assertCanBeInside(
  tx: Pick<OrganizationTransaction, "asset" | "category">,
  organizationId: string,
  categoryId: string,
  containerId: string,
): Promise<void> {
  if (!isContainable(await groupOf(tx, organizationId, categoryId)))
    throw new NotContainable();
  const cart = await tx.asset.findFirst({
    where: { id: containerId, organizationId, deletedAt: null },
    select: { categoryId: true, containerId: true, state: true },
  });
  if (!cart) throw new ContainerNotFound();
  const group = await groupOf(tx, organizationId, cart.categoryId);
  if (!canHold({ ...cart, group })) throw new NotACart();
}

/** Where an asset is: in a place or inside a cart, exactly one of the two. */
export interface AssetLocation {
  placeId: string | null;
  containerId: string | null;
}

/**
 * Refuse a destination that is not one place or one cart, a place that is not
 * of the organization and a cart that cannot hold the asset. A creation and a
 * move keep these rules together. Call with the organization locked.
 */
async function assertDestination(
  tx: Pick<OrganizationTransaction, "asset" | "category" | "place">,
  organizationId: string,
  categoryId: string,
  { placeId, containerId }: AssetLocation,
): Promise<void> {
  if ((placeId === null) === (containerId === null)) throw new InvalidAsset();
  if (placeId) await assertPlaceExists(tx, organizationId, placeId);
  if (containerId)
    await assertCanBeInside(tx, organizationId, categoryId, containerId);
}

/** Whether something not deleted is inside the asset. */
async function hasContents(
  tx: Pick<OrganizationTransaction, "asset">,
  assetId: string,
): Promise<boolean> {
  const inside = await tx.asset.findFirst({
    where: { containerId: assetId, deletedAt: null },
    select: { id: true },
  });
  return inside !== null;
}

/** Whether someone holds the asset now: an assignment not yet closed. */
async function isAssigned(
  tx: Pick<OrganizationTransaction, "assignment">,
  assetId: string,
): Promise<boolean> {
  const held = await tx.assignment.findFirst({
    where: { assetId, closedById: null },
    select: { id: true },
  });
  return held !== null;
}

/** Whether the asset has any movement, which is history that stays. */
async function hasMovements(
  tx: Pick<OrganizationTransaction, "movement">,
  assetId: string,
): Promise<boolean> {
  const moved = await tx.movement.findFirst({
    where: { assetId },
    select: { id: true },
  });
  return moved !== null;
}

/** Call with the organization locked, so no one takes the code meanwhile. */
async function assertCodeFree(
  tx: Pick<OrganizationTransaction, "asset">,
  code: string,
  assetId?: string,
): Promise<void> {
  const other = await tx.asset.findFirst({
    where: {
      codeKey: assetCodeKey(code),
      deletedAt: null,
      ...(assetId && { id: { not: assetId } }),
    },
    select: { id: true },
  });
  if (other) throw new AssetCodeTaken();
}

/** The asset, which is not found when it was deleted. */
export async function findAsset(
  tx: Pick<OrganizationTransaction, "asset">,
  organizationId: string,
  assetId: string,
) {
  const row = await tx.asset.findFirst({
    where: { id: assetId, organizationId, deletedAt: null },
    select: SELECT_WITH_TOKEN,
  });
  if (!row) throw new AssetNotFound();
  return row;
}

/** The asset, if it can still be changed: a baja is for good. */
export async function findEditableAsset(
  tx: Pick<OrganizationTransaction, "asset">,
  organizationId: string,
  assetId: string,
) {
  const row = await findAsset(tx, organizationId, assetId);
  if (row.state === "DE_BAJA")
    throw new AssetDecommissioned("A decommissioned asset cannot be edited");
  return row;
}

interface AssetListQuery {
  words: string[];
  categoryId?: string;
  placeId?: string;
  /** What is inside this cart. */
  containerId?: string;
  state?: AssetState;
  cursor?: { createdAt: Date; id: string };
  acquisitionDate?: DayRange;
  expiryDate?: DayRange;
}

/** Both days are included; an asset without the date is in no range. */
interface DayRange {
  gte?: Date;
  lte?: Date;
}

/** One value of the query, which must be text; undefined when it is not sent. */
function queryText(sent: unknown): string | undefined {
  if (sent === undefined) return undefined;
  if (typeof sent !== "string") throw new InvalidAsset();
  return sent;
}

/** The days between two calendar days, either of which may be left out. */
function dayRange(sentFrom: unknown, sentTo: unknown): DayRange | undefined {
  const [from, to] = [sentFrom, sentTo].map((sent) => {
    const written = queryText(sent);
    if (written === undefined) return undefined;
    const valid = calendarDate(written);
    if (!valid) throw new InvalidAsset();
    return valid;
  });
  if (!from && !to) return undefined;
  if (from && to && from > to) throw new InvalidAsset();
  return {
    ...(from && { gte: date(from) as Date }),
    ...(to && { lte: date(to) as Date }),
  };
}

/** What a search, filters and a cursor ask for; what is not known is ignored. */
function readListQuery(
  sent: Readonly<Record<string, unknown>>,
): AssetListQuery {
  const words = searchWords(queryText(sent.q) ?? "");
  if (!words) throw new InvalidAsset();
  const state = queryText(sent.state);
  if (
    state !== undefined &&
    !(LISTABLE_STATES as readonly string[]).includes(state)
  )
    throw new InvalidAsset();
  const cursorText = queryText(sent.cursor);
  const cursor =
    cursorText === undefined ? undefined : decodeCursor(cursorText);
  if (cursor === null) throw new InvalidAsset();
  const acquisitionDate = dayRange(sent.acquiredFrom, sent.acquiredTo);
  const expiryDate = dayRange(sent.expiresFrom, sent.expiresTo);
  return {
    words,
    ...(sent.categoryId !== undefined && {
      categoryId: identifier(queryText(sent.categoryId)),
    }),
    ...(sent.placeId !== undefined && {
      placeId: identifier(queryText(sent.placeId)),
    }),
    ...(sent.containerId !== undefined && {
      containerId: identifier(queryText(sent.containerId)),
    }),
    ...(state !== undefined && { state: state as AssetState }),
    ...(cursor && { cursor }),
    ...(acquisitionDate && { acquisitionDate }),
    ...(expiryDate && { expiryDate }),
  };
}

/** A place and every place inside it, at any depth. */
export async function placeAndInside(
  tx: Pick<OrganizationTransaction, "place">,
  placeId: string,
): Promise<string[]> {
  const places = await tx.place.findMany({
    select: { id: true, parentId: true },
  });
  const inside = new Map<string, string[]>();
  for (const { id, parentId } of places)
    if (parentId) inside.set(parentId, [...(inside.get(parentId) ?? []), id]);
  const known = new Set(places.map(({ id }) => id));
  const found = known.has(placeId) ? [placeId] : [];
  // The list grows as it is read, so each place is visited once.
  for (const id of found) found.push(...(inside.get(id) ?? []));
  return found;
}

/**
 * The carts in those places that have something inside. What is inside has no
 * place of its own, so it is found by its cart.
 */
export async function cartsIn(
  tx: Pick<OrganizationTransaction, "asset">,
  places: string[],
): Promise<string[]> {
  if (places.length === 0) return [];
  const held = await tx.asset.findMany({
    where: { containerId: { not: null }, deletedAt: null },
    select: { containerId: true },
  });
  const ids = [
    ...new Set(held.flatMap(({ containerId }) => containerId ?? [])),
  ];
  if (ids.length === 0) return [];
  const carts = await tx.asset.findMany({
    where: { id: { in: ids }, placeId: { in: places } },
    select: { id: true },
  });
  return carts.map(({ id }) => id);
}

/** The assets a query asks for, whatever page of them is read. */
async function asked(tx: OrganizationTransaction, query: AssetListQuery) {
  const places = query.placeId
    ? await placeAndInside(tx, query.placeId)
    : undefined;
  // What is inside a cart is where the cart is.
  const carts = places ? await cartsIn(tx, places) : [];
  const { cursor } = query;
  const and = [
    ...query.words.map((word) => ({
      searchKey: { contains: escapeLike(word) },
    })),
    ...(cursor
      ? [
          {
            OR: [
              { createdAt: { lt: cursor.createdAt } },
              { createdAt: cursor.createdAt, id: { lt: cursor.id } },
            ],
          },
        ]
      : []),
  ];
  return {
    deletedAt: null,
    state: query.state ?? { not: "DE_BAJA" as const },
    ...(query.categoryId && { categoryId: query.categoryId }),
    ...(query.containerId && { containerId: query.containerId }),
    ...(query.acquisitionDate && { acquisitionDate: query.acquisitionDate }),
    ...(query.expiryDate && { expiryDate: query.expiryDate }),
    ...(places &&
      (carts.length === 0
        ? { placeId: { in: places } }
        : {
            OR: [{ placeId: { in: places } }, { containerId: { in: carts } }],
          })),
    ...(and.length > 0 && { AND: and }),
  };
}

/** The list's order: newest first. */
const NEWEST_FIRST: { createdAt?: "desc"; id?: "desc" }[] = [
  { createdAt: "desc" },
  { id: "desc" },
];

/** Every asset that is not deleted, as each is answered when read by itself. */
export async function readAssetsWithTokens(
  tx: Pick<OrganizationTransaction, "asset">,
  organizationId: string,
) {
  const rows = await tx.asset.findMany({
    where: { organizationId, deletedAt: null },
    orderBy: NEWEST_FIRST,
    select: SELECT_WITH_TOKEN,
  });
  return rows.map(viewWithToken);
}

/**
 * A page of the assets of the organization, newest first, without the deleted
 * ones, nor the DE_BAJA unless that state is asked for. `nextCursor` is where
 * the following page starts, or null when this was the last.
 */
export async function listAssets(
  db: PrismaClient,
  organizationId: string,
  sent: Readonly<Record<string, unknown>> = {},
) {
  const query = readListQuery(sent);
  const { rows, containers } = await inOrganization(
    db,
    organizationId,
    async (tx) => {
      const found = await tx.asset.findMany({
        where: await asked(tx, query),
        orderBy: NEWEST_FIRST,
        // One more than the page tells whether there is a next one.
        take: LISTED + 1,
        select: SELECT_LISTED,
      });
      // The carts of this page, so that it can say where each asset is.
      const held = [
        ...new Set(
          found
            .slice(0, LISTED)
            .flatMap(({ containerId }) => containerId ?? []),
        ),
      ];
      const containers =
        held.length === 0
          ? []
          : await tx.asset.findMany({
              where: { id: { in: held } },
              select: { id: true, code: true, name: true, placeId: true },
            });
      return { rows: found, containers };
    },
    WAIT_LIMITS,
  );
  const page = rows.slice(0, LISTED);
  const last = page.at(-1);
  return {
    assets: page.map(view),
    containers,
    nextCursor:
      rows.length > LISTED && last
        ? encodeCursor(last.createdAt, last.id)
        : null,
  };
}

/** An asset with what a sheet says of it by name. */
export interface AssetToExport extends AssetRecord {
  category: string;
  /** The names of its place, from the outermost; none inside a cart. */
  place: string[];
  /** The code of the cart it is inside. */
  cart: string | null;
  /** The RUT of who holds it. */
  heldBy: string | null;
}

const named = <Named extends { id: string }>(rows: Named[]) =>
  new Map(rows.map((row) => [row.id, row]));

/**
 * Every asset the list has for the same query, in its order, whatever the page.
 * The caller must authorize first.
 */
export async function listAssetsToExport(
  db: PrismaClient,
  organizationId: string,
  sent: Readonly<Record<string, unknown>>,
): Promise<AssetToExport[]> {
  // A cursor would leave out what comes before it.
  if (sent.cursor !== undefined) throw new InvalidAsset();
  const query = readListQuery(sent);
  return inOrganization(
    db,
    organizationId,
    async (tx) => {
      const rows = await tx.asset.findMany({
        where: await asked(tx, query),
        orderBy: NEWEST_FIRST,
        select: SELECT,
      });
      const categories = named(
        await tx.category.findMany({ select: { id: true, name: true } }),
      );
      const pathOf = placePaths(
        await tx.place.findMany({
          select: { id: true, name: true, parentId: true },
        }),
      );
      const held = new Set(
        rows.flatMap(({ containerId }) => containerId ?? []),
      );
      const carts = named(
        await tx.asset.findMany({
          where: { id: { in: [...held] } },
          select: { id: true, code: true },
        }),
      );
      const holders = new Map(
        (
          await tx.assignment.findMany({
            where: { closedById: null },
            select: { assetId: true, personId: true },
          })
        ).map(({ assetId, personId }) => [assetId, personId]),
      );
      const people = named(
        await tx.person.findMany({ select: { id: true, rut: true } }),
      );
      return rows.map((row) => ({
        ...toRecord(row),
        category: categories.get(row.categoryId)?.name ?? "",
        place: pathOf(row.placeId),
        cart: carts.get(row.containerId ?? "")?.code ?? null,
        heldBy: people.get(holders.get(row.id) ?? "")?.rut ?? null,
      }));
    },
    WAIT_LIMITS,
  );
}

export async function readAsset(
  db: PrismaClient,
  organizationId: string,
  assetId: string,
) {
  const row = await inOrganization(
    db,
    organizationId,
    (tx) => findAsset(tx, organizationId, assetId),
    WAIT_LIMITS,
  );
  return viewWithToken(row);
}

interface AssetChange {
  organizationId: string;
  /** Who changes it, taken from their authenticated session. */
  actorAccountId: string;
  /** The fields as received; they are checked here. */
  fields: Readonly<Record<string, unknown>>;
}

/**
 * Run a write that stores new unique values, such as a QR token. One already
 * taken aborts the transaction, so the whole of it runs once more, with others.
 */
export async function onceMoreIfTaken<Result>(
  write: () => Promise<Result>,
): Promise<Result> {
  try {
    return await write();
  } catch (error) {
    // Prisma's code for a unique constraint.
    if ((error as { code?: unknown }).code !== "P2002") throw error;
    return write();
  }
}

/** A write that stores one new QR token, tried again with another. */
const withNewQrToken = <Result>(write: (qrToken: string) => Promise<Result>) =>
  onceMoreIfTaken(() => write(issueQrToken()));

/**
 * What every creation does with a new record: the checks against what the
 * organization has, and the insert. Call with the organization locked, after
 * authorizing; the caller records it with `creation`.
 */
async function insertAsset(
  tx: Pick<OrganizationTransaction, "asset" | "category" | "place">,
  organizationId: string,
  record: AssetRecord,
  qrToken: string,
) {
  await assertCategoryExists(tx, organizationId, record.categoryId);
  await assertDestination(tx, organizationId, record.categoryId, record);
  await assertCodeFree(tx, record.code);
  return tx.asset.create({
    data: { organizationId, qrToken, ...toColumns(record) },
    select: SELECT,
  });
}

/** Whose change it is: the organization and who makes it. */
interface Author {
  organizationId: string;
  actorAccountId: string;
}

/** The audit record of one creation. */
const creation = (
  { organizationId, actorAccountId }: Author,
  entityId: string,
  after: AssetRecord,
) => ({
  organizationId,
  actorAccountId,
  action: "asset.created" as const,
  entityId,
  after,
});

/** One asset of several created together. */
export interface NewAsset {
  /** The fields as a creation receives them; they are checked here. */
  fields: Readonly<Record<string, unknown>>;
  /**
   * The position, in the same list, of the cart it goes inside, when that cart
   * is created with it and so has no identifier yet.
   */
  cartAt?: number;
}

/**
 * Create several assets, each under the rules of a single creation, inside a
 * transaction that holds the organization's lock and has checked who makes it.
 * Their identifiers are answered in the order given. A unique value already
 * taken fails the transaction: run it with `onceMoreIfTaken`.
 */
export async function createAssets(
  tx: Pick<
    OrganizationTransaction,
    "asset" | "auditEvent" | "category" | "place" | "workOrder"
  >,
  author: Author,
  assets: readonly NewAsset[],
): Promise<string[]> {
  const ids: string[] = [];
  const records: AuditEntry[] = [];
  const add = async (at: number, fields: NewAsset["fields"]) => {
    const record = newRecord(fields);
    const { id } = await insertAsset(
      tx,
      author.organizationId,
      record,
      issueQrToken(),
    );
    ids[at] = id;
    records.push(creation(author, id, record));
    // An asset that starts in maintenance has the order that says why.
    if (record.state === "EN_MANTENCION")
      records.push(await openOrderForNewAsset(tx, author, id));
  };
  // The carts of the list are in a place, so they exist before what they hold.
  for (const [at, { fields, cartAt }] of assets.entries())
    if (cartAt === undefined) await add(at, fields);
  for (const [at, { fields, cartAt }] of assets.entries())
    if (cartAt !== undefined)
      await add(at, { ...fields, containerId: ids[cartAt] });
  await recordAudits(tx, records);
  return ids;
}

/** The caller must authorize first; it is checked again once locked. */
export async function createAsset(db: PrismaClient, input: AssetChange) {
  const { organizationId, actorAccountId } = input;
  const record = newRecord(input.fields);
  return withNewQrToken((qrToken) =>
    inOrganization(
      db,
      organizationId,
      async (tx) => {
        await lockOrganization(tx, organizationId);
        await assertStillManagesInventory(tx, organizationId, actorAccountId);
        const row = await insertAsset(tx, organizationId, record, qrToken);
        await recordAudit(tx, creation(input, row.id, record));
        // An asset that starts in maintenance has the order that says why.
        if (record.state === "EN_MANTENCION")
          await recordAudit(tx, await openOrderForNewAsset(tx, input, row.id));
        return view(row);
      },
      options,
    ),
  );
}

interface AssetUpdate extends AssetChange {
  assetId: string;
}

/**
 * Change the fields sent and no others; the rules apply to the asset that
 * results. What it already has changes nothing. Where it is, a place or a cart,
 * is not edited: it moves with a transfer. Nor is its state, which follows its
 * orders: sending the one it has is not changing it. The caller must authorize
 * first; it is checked again once locked.
 */
export async function updateAsset(db: PrismaClient, input: AssetUpdate) {
  const { organizationId, actorAccountId, assetId } = input;
  if (
    Object.hasOwn(input.fields, "placeId") ||
    Object.hasOwn(input.fields, "containerId")
  )
    throw new InvalidAsset();
  const changes = validChanges(input.fields);
  if (Object.keys(changes).length === 0) throw new InvalidAsset();
  return inOrganization(
    db,
    organizationId,
    async (tx) => {
      await lockOrganization(tx, organizationId);
      await assertStillManagesInventory(tx, organizationId, actorAccountId);
      const current = await findEditableAsset(tx, organizationId, assetId);
      const before = toRecord(current);
      // The state is opened and closed by the orders of the asset.
      if (changes.state !== undefined && changes.state !== before.state)
        throw new InvalidAsset();
      const after: AssetRecord = { ...before, ...changes };
      assertConsistent(after);
      const fields = Object.keys(after) as (keyof AssetRecord)[];
      if (fields.every((field) => after[field] === before[field]))
        return view(current);
      const recategorized = after.categoryId !== before.categoryId;
      if (recategorized)
        await assertCategoryExists(tx, organizationId, after.categoryId);
      if (after.containerId && recategorized)
        await assertCanBeInside(
          tx,
          organizationId,
          after.categoryId,
          after.containerId,
        );
      if (
        recategorized &&
        !isCartGroup(await groupOf(tx, organizationId, after.categoryId)) &&
        (await hasContents(tx, assetId))
      )
        throw new CartHasContents(
          "A cart with contents must stay Material Mayor",
        );
      // A cart is not assigned, so what is held does not become one.
      if (
        recategorized &&
        isCartGroup(await groupOf(tx, organizationId, after.categoryId)) &&
        (await isAssigned(tx, assetId))
      )
        throw new AssetAssigned(
          "An assigned asset cannot change to Material Mayor until it is returned",
        );
      await assertCodeFree(tx, after.code, assetId);
      const row = await tx.asset.update({
        where: { id: assetId },
        data: toColumns(after),
        select: SELECT,
      });
      await recordAudit(tx, {
        organizationId,
        actorAccountId,
        action: "asset.updated",
        entityId: assetId,
        before,
        after,
      });
      return view(row);
    },
    options,
  );
}

interface QrRegeneration {
  organizationId: string;
  /** Who asks, taken from their authenticated session. */
  actorAccountId: string;
  assetId: string;
}

/**
 * Give an asset a new QR token, for a label lost or damaged: the old one stops
 * working at once. The caller must authorize first; it is checked again once
 * locked.
 */
export async function regenerateQrToken(
  db: PrismaClient,
  input: QrRegeneration,
) {
  const { organizationId, actorAccountId, assetId } = input;
  return withNewQrToken((qrToken) =>
    inOrganization(
      db,
      organizationId,
      async (tx) => {
        await lockOrganization(tx, organizationId);
        await assertStillManagesInventory(tx, organizationId, actorAccountId);
        const { state } = await findAsset(tx, organizationId, assetId);
        if (state === "DE_BAJA")
          throw new AssetDecommissioned(
            "A decommissioned asset cannot get a new QR",
          );
        const row = await tx.asset.update({
          where: { id: assetId },
          data: { qrToken },
          select: SELECT_WITH_TOKEN,
        });
        await recordAudit(tx, {
          organizationId,
          actorAccountId,
          action: "asset.qr_regenerated",
          entityId: assetId,
        });
        return viewWithToken(row);
      },
      options,
    ),
  );
}

/** Where an asset leaves to when its cart no longer holds it: the cart's place. */
async function releasedFrom(
  tx: Pick<OrganizationTransaction, "asset">,
  organizationId: string,
  containerId: string,
) {
  const cart = await tx.asset.findFirst({
    where: { id: containerId, organizationId },
    select: { placeId: true },
  });
  // The database does not let a cart be without a place, nor inside another.
  if (!cart?.placeId) throw new Error("A cart has no place");
  return { containerId: null, placeId: cart.placeId };
}

/**
 * Retire the asset for good, on the day and for the reason sent: it stays in
 * the history and keeps its code, but it is not changed any more. The day has
 * come (in UTC, as the server counts it) and is not before the asset was
 * acquired. The caller must authorize first; it is checked again once locked.
 */
export async function decommissionAsset(
  db: PrismaClient,
  input: AssetUpdate,
  clock: Clock = systemClock,
) {
  const { organizationId, actorAccountId, assetId } = input;
  const decommission = readDecommission(input.fields);
  if (!decommission) throw new InvalidAsset();
  return inOrganization(
    db,
    organizationId,
    async (tx) => {
      await lockOrganization(tx, organizationId);
      await assertStillManagesInventory(tx, organizationId, actorAccountId);
      const current = await findAsset(tx, organizationId, assetId);
      if (current.state === "DE_BAJA")
        throw new AssetDecommissioned("The asset is already decommissioned");
      if (await isAssigned(tx, assetId))
        throw new AssetAssigned(
          "An assigned asset cannot be decommissioned until it is returned",
        );
      if (await hasContents(tx, assetId))
        throw new CartHasContents(
          "A cart with contents cannot be decommissioned until it is empty",
        );
      if (await hasOpenWorkOrder(tx, assetId))
        throw new AssetHasOpenWorkOrder();
      const allowed = allowsDecommissionOn(decommission.decommissionedOn, {
        today: clock().toISOString().slice(0, 10),
        acquisitionDate: day(current.acquisitionDate),
      });
      if (!allowed) throw new InvalidAsset();
      // A baja is final, so what is inside a cart is taken out of it, to the
      // cart's place, in the same change.
      const released = current.containerId
        ? await releasedFrom(tx, organizationId, current.containerId)
        : undefined;
      const row = await tx.asset.update({
        where: { id: assetId },
        data: {
          state: "DE_BAJA",
          decommissionedOn: date(decommission.decommissionedOn),
          decommissionReason: decommission.decommissionReason,
          ...released,
        },
        select: SELECT,
      });
      await recordAudit(tx, {
        organizationId,
        actorAccountId,
        action: "asset.decommissioned",
        entityId: assetId,
        before: {
          state: current.state,
          ...(current.containerId && { containerId: current.containerId }),
        },
        after: { state: "DE_BAJA", ...decommission, ...released },
      });
      return view(row);
    },
    options,
  );
}

interface AssetDeletion {
  organizationId: string;
  /** Who deletes it, taken from their authenticated session. */
  actorAccountId: string;
  assetId: string;
}

/**
 * Delete an asset that was registered by mistake: it is no longer listed,
 * read or scanned, and its code can be used again. One that was retired is not
 * a mistake and stays in the history. Nor is one with a movement or a work
 * order, nor a cart that has contents. The caller must authorize first; it is
 * checked again once locked.
 */
export async function deleteAsset(
  db: PrismaClient,
  input: AssetDeletion,
  clock: Clock = systemClock,
): Promise<void> {
  const { organizationId, actorAccountId, assetId } = input;
  await inOrganization(
    db,
    organizationId,
    async (tx) => {
      await lockOrganization(tx, organizationId);
      await assertStillManagesInventory(tx, organizationId, actorAccountId);
      const current = await findAsset(tx, organizationId, assetId);
      if (current.state === "DE_BAJA")
        throw new AssetDecommissioned(
          "A decommissioned asset cannot be deleted",
        );
      if (await hasMovements(tx, assetId)) throw new AssetHasMovements();
      if (await hasWorkOrders(tx, assetId)) throw new AssetHasWorkOrders();
      if (await hasInspections(tx, assetId)) throw new AssetHasInspections();
      if (await hasContents(tx, assetId))
        throw new CartHasContents(
          "A cart with contents cannot be deleted until it is empty",
        );
      await tx.asset.update({
        where: { id: assetId },
        data: { deletedAt: clock() },
        select: { id: true },
      });
      await recordAudit(tx, {
        organizationId,
        actorAccountId,
        action: "asset.deleted",
        entityId: assetId,
        before: toRecord(current),
      });
    },
    options,
  );
}

/** What a movement needs to know of an asset to decide whether it applies. */
export interface AssetPlacement extends AssetLocation {
  id: string;
  categoryId: string;
  state: AssetState;
  /** Whether it is a cart: the one kind of asset that holds others. */
  isCart: boolean;
}

/**
 * Where an asset is and what it is, for a movement. It is not found when it was
 * deleted. Call with the organization locked.
 */
export async function readAssetPlacement(
  tx: Pick<OrganizationTransaction, "asset" | "category">,
  organizationId: string,
  assetId: string,
): Promise<AssetPlacement> {
  const { id, categoryId, state, placeId, containerId } = await findAsset(
    tx,
    organizationId,
    assetId,
  );
  return {
    id,
    categoryId,
    state,
    placeId,
    containerId,
    isCart: isCartGroup(await groupOf(tx, organizationId, categoryId)),
  };
}

/**
 * The assets, not deleted, that hold one of those codes, ignoring case, with
 * what says whether each can be a cart.
 */
export async function findAssetsByCode(
  tx: Pick<OrganizationTransaction, "asset">,
  organizationId: string,
  codes: readonly string[],
) {
  if (codes.length === 0) return [];
  return tx.asset.findMany({
    where: {
      codeKey: { in: [...new Set(codes.map(assetCodeKey))] },
      organizationId,
      deletedAt: null,
    },
    select: {
      id: true,
      codeKey: true,
      categoryId: true,
      state: true,
      containerId: true,
    },
  });
}

/** The code and the name of each asset of the organization named. */
export async function readAssetLabels(
  tx: Pick<OrganizationTransaction, "asset">,
  organizationId: string,
  assetIds: string[],
): Promise<{ id: string; code: string; name: string }[]> {
  if (assetIds.length === 0) return [];
  return tx.asset.findMany({
    where: { id: { in: assetIds }, organizationId },
    select: { id: true, code: true, name: true },
  });
}

/**
 * Put an asset in a place or inside a cart, under the rules a new asset has:
 * the place is of the organization, and a cart is a live Material Mayor asset
 * in a place, which holds what is not Material Mayor, one level only. What is
 * inside a cart has no place of its own, so a cart that moves takes its
 * contents with it. The movement that does this records it. Call with the
 * organization locked, after authorizing.
 */
export async function moveAsset(
  tx: Pick<OrganizationTransaction, "asset" | "category" | "place">,
  organizationId: string,
  asset: { id: string; categoryId: string },
  to: AssetLocation,
): Promise<void> {
  await assertDestination(tx, organizationId, asset.categoryId, to);
  await tx.asset.update({
    where: { id: asset.id },
    data: { placeId: to.placeId, containerId: to.containerId },
    select: { id: true },
  });
}
