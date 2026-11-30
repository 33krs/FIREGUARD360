import type {
  AssetState,
  PrismaClient,
} from "../../../generated/prisma/client";
import { recordAudit } from "../../auditoria";
import {
  assertPlaceExists,
  assertStillManagesInventory,
  lockOrganization,
} from "../../organizaciones";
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
  type AssetValues,
} from "../dominio/asset";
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

/** The asset is DE_BAJA, so no new label is made for it. */
export class AssetDecommissioned extends Error {
  constructor() {
    super("A decommissioned asset cannot get a new QR");
  }
}

// Read committed: each check made after the lock must see what the previous
// holder committed. The limits let a burst of changes wait for it.
const options = { isolationLevel: "ReadCommitted" as const, ...WAIT_LIMITS };

/** How many assets the list holds. */
const LISTED = 50;

const SELECT = {
  id: true,
  code: true,
  name: true,
  categoryId: true,
  placeId: true,
  state: true,
  brand: true,
  model: true,
  serialNumber: true,
  acquisitionDate: true,
  expiryDate: true,
  cost: true,
  usefulLifeMonths: true,
  residualValue: true,
} as const;

/**
 * One asset read by itself also has the token of its QR. It is no part of the
 * record, so neither the list nor the audit has it.
 */
const SELECT_WITH_TOKEN = { ...SELECT, qrToken: true } as const;

/** What an asset records, as the API answers it and the audit keeps it. */
type AssetRecord = Omit<AssetValues, "state"> & {
  categoryId: string;
  placeId: string;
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
};

const day = (date: Date | null) => date && date.toISOString().slice(0, 10);

const date = (day: string | null) => day && new Date(`${day}T00:00:00.000Z`);

function toRecord(row: Row): AssetRecord {
  return {
    code: row.code,
    name: row.name,
    categoryId: row.categoryId,
    placeId: row.placeId,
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
    acquisitionDate: date(record.acquisitionDate),
    expiryDate: date(record.expiryDate),
    cost: record.cost === null ? null : BigInt(record.cost),
    residualValue: BigInt(record.residualValue),
  };
}

const view = (row: Row) => ({ id: row.id, ...toRecord(row) });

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

/** The fields sent, as stored. */
function validChanges(
  sent: Readonly<Record<string, unknown>>,
): Partial<AssetRecord> {
  const values = assetValues(sent);
  if (!values) throw new InvalidAsset();
  const categoryId = identifier(sent.categoryId);
  const placeId = identifier(sent.placeId);
  return {
    ...values,
    ...(categoryId && { categoryId }),
    ...(placeId && { placeId }),
  };
}

function assertConsistent({ cost, residualValue }: AssetRecord): void {
  if (!amountsAgree(cost, residualValue)) throw new InvalidAsset();
}

/** A new asset: what is required must be sent, the rest starts empty. */
function newRecord(sent: Readonly<Record<string, unknown>>): AssetRecord {
  const { code, name, categoryId, placeId, state, ...rest } =
    validChanges(sent);
  if (!code || !name || !categoryId || !placeId || !state)
    throw new InvalidAsset();
  const record: AssetRecord = {
    code,
    name,
    categoryId,
    placeId,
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

/** Refuse a category or a place that is not of the organization. */
async function assertReferences(
  tx: Pick<OrganizationTransaction, "category" | "place">,
  organizationId: string,
  { categoryId, placeId }: { categoryId?: string; placeId?: string },
): Promise<void> {
  if (categoryId) {
    const category = await tx.category.findFirst({
      where: { id: categoryId, organizationId },
      select: { id: true },
    });
    if (!category) throw new CategoryNotFound();
  }
  if (placeId) await assertPlaceExists(tx, organizationId, placeId);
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

async function findAsset(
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

/** The newest assets of the organization, without the deleted ones. */
export async function listAssets(db: PrismaClient, organizationId: string) {
  const rows = await inOrganization(
    db,
    organizationId,
    (tx) =>
      tx.asset.findMany({
        where: { deletedAt: null },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: LISTED,
        select: SELECT,
      }),
    WAIT_LIMITS,
  );
  return rows.map(view);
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
 * Run a write that stores a new QR token. A unique value already taken aborts
 * the transaction, so the whole of it runs once more, with another token.
 */
async function withNewQrToken<Result>(
  write: (qrToken: string) => Promise<Result>,
): Promise<Result> {
  try {
    return await write(issueQrToken());
  } catch (error) {
    // Prisma's code for a unique constraint.
    if ((error as { code?: unknown }).code !== "P2002") throw error;
    return write(issueQrToken());
  }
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
        await assertReferences(tx, organizationId, record);
        await assertCodeFree(tx, record.code);
        const row = await tx.asset.create({
          data: { organizationId, qrToken, ...toColumns(record) },
          select: SELECT,
        });
        await recordAudit(tx, {
          organizationId,
          actorAccountId,
          action: "asset.created",
          entityId: row.id,
          after: record,
        });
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
 * results. What it already has changes nothing. The caller must authorize
 * first; it is checked again once locked.
 */
export async function updateAsset(db: PrismaClient, input: AssetUpdate) {
  const { organizationId, actorAccountId, assetId } = input;
  const changes = validChanges(input.fields);
  if (Object.keys(changes).length === 0) throw new InvalidAsset();
  return inOrganization(
    db,
    organizationId,
    async (tx) => {
      await lockOrganization(tx, organizationId);
      await assertStillManagesInventory(tx, organizationId, actorAccountId);
      const current = await findAsset(tx, organizationId, assetId);
      const before = toRecord(current);
      const after: AssetRecord = { ...before, ...changes };
      assertConsistent(after);
      const fields = Object.keys(after) as (keyof AssetRecord)[];
      if (fields.every((field) => after[field] === before[field]))
        return view(current);
      await assertReferences(tx, organizationId, {
        ...(after.categoryId !== before.categoryId && {
          categoryId: after.categoryId,
        }),
        ...(after.placeId !== before.placeId && { placeId: after.placeId }),
      });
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
        if (state === "DE_BAJA") throw new AssetDecommissioned();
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
