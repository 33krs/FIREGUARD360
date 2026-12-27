import type { PrismaClient } from "../../../generated/prisma/client";
import { recordAudit } from "../../auditoria";
import {
  assertNotRefusedBefore,
  GONE,
  keepForReview,
  KeptForReview,
} from "../../discrepancias";
import {
  AssetNotFound,
  ContainerNotFound,
  NotACart,
  NotContainable,
  moveAsset,
  readAssetLabels,
  readAssetPlacement,
  readAssetsWithTokens,
  type AssetPlacement,
} from "../../inventario";
import {
  PersonNotFound,
  PlaceNotFound,
  assertStillRecordsMovements,
  findPerson,
  lockOrganization,
} from "../../organizaciones";
import { systemClock, type Clock } from "../../../common/clock";
import { readDoneAt } from "../../../common/queued";
import {
  canonicalOrganizationId as canonicalUuid,
  inOrganization,
  WAIT_LIMITS,
  type OrganizationTransaction,
} from "../../../common/organization-scope";
import {
  assignmentRefusal,
  isPastDue,
  isSameRequest,
  KIND_NAMES,
  readMovement,
  REFUSALS,
  returnRefusal,
  STORED_KINDS,
  transferRefusal,
  type HeldAsset,
  type MovementKind,
  type MovementRequest,
  type StoredKind,
  type StoredMovement,
  type Whereabouts,
} from "../dominio/movement";

/** The request cannot be read: see `readMovement`. */
export class InvalidMovement extends Error {}

/** A rule of the movements refuses it; the message says which. */
export class MovementRefused extends Error {}

/** The identifier of the operation was used for another request. */
export class OperationReused extends Error {
  constructor() {
    super("That operation was already used for another request");
  }
}

// Read committed: each check made after the lock must see what the previous
// holder committed. The limits let a burst of changes wait for it.
const options = { isolationLevel: "ReadCommitted" as const, ...WAIT_LIMITS };

const SELECT = {
  id: true,
  operationId: true,
  kind: true,
  assetId: true,
  personId: true,
  fromPlaceId: true,
  fromContainerId: true,
  toPlaceId: true,
  toContainerId: true,
  dueOn: true,
  note: true,
  createdAt: true,
  occurredAt: true,
} as const;

interface Row {
  id: string;
  operationId: string;
  kind: StoredKind;
  assetId: string;
  personId: string | null;
  fromPlaceId: string | null;
  fromContainerId: string | null;
  toPlaceId: string | null;
  toContainerId: string | null;
  dueOn: Date | null;
  note: string | null;
  createdAt: Date;
  occurredAt: Date | null;
}

/** A movement as the API answers it: never the account that recorded it. */
export interface MovementView {
  id: string;
  /** What one done without signal names as the last the phone knew. */
  operationId: string;
  kind: MovementKind;
  assetId: string;
  /** Who held the asset: the person of an assignment, and of the return of it. */
  personId: string | null;
  /** An assignment leaves the asset where it is, so it has neither. */
  from: Whereabouts | null;
  to: Whereabouts | null;
  /** `YYYY-MM-DD`. */
  dueOn: string | null;
  note: string | null;
  /** When it happened: for one done without signal, before it arrived. */
  recordedAt: string;
}

const day = (date: Date | null) => date && date.toISOString().slice(0, 10);

const date = (text: string | null) => text && new Date(`${text}T00:00:00.000Z`);

function view(row: Row, personId: string | null = row.personId): MovementView {
  const moved = row.kind !== STORED_KINDS.assignment;
  return {
    id: row.id,
    operationId: row.operationId,
    kind: KIND_NAMES[row.kind],
    assetId: row.assetId,
    personId,
    from: moved
      ? { placeId: row.fromPlaceId, containerId: row.fromContainerId }
      : null,
    to: moved
      ? { placeId: row.toPlaceId, containerId: row.toContainerId }
      : null,
    dueOn: day(row.dueOn),
    note: row.note,
    recordedAt: happenedAt(row),
  };
}

/** When it happened: as it is recorded, unless it was done without signal. */
function happenedAt(row: { createdAt: Date; occurredAt: Date | null }) {
  return (row.occurredAt ?? row.createdAt).toISOString();
}

const stored = (row: Row): StoredMovement => ({
  ...row,
  dueOn: day(row.dueOn),
});

const whereabouts = ({ placeId, containerId }: Whereabouts): Whereabouts => ({
  placeId,
  containerId,
});

interface MovementInput {
  organizationId: string;
  /** Who records it, taken from their authenticated session. */
  actorAccountId: string;
  assetId: string;
  /** The fields as received; they are read here. */
  fields: Readonly<Record<string, unknown>>;
}

/** What a movement records, besides what its kind adds. */
interface Recording {
  tx: OrganizationTransaction;
  organizationId: string;
  actorAccountId: string;
  asset: AssetPlacement;
  /** The assignment that has not been closed: someone holds the asset. */
  held: { id: string; personId: string } | null;
  /** When it was done, for one done without signal; otherwise null. */
  occurredAt: Date | null;
}

/** The assignment of an asset that is not closed, if someone holds it. */
function findHolder(
  tx: Pick<OrganizationTransaction, "assignment">,
  assetId: string,
) {
  return tx.assignment.findFirst({
    where: { assetId, closedById: null },
    select: { id: true, personId: true },
  });
}

const asHeld = (asset: AssetPlacement, assigned: boolean): HeldAsset => ({
  state: asset.state,
  isCart: asset.isCart,
  assigned,
  placeId: asset.placeId,
  containerId: asset.containerId,
});

function refuse(reason: string | null): void {
  if (reason !== null) throw new MovementRefused(reason);
}

async function assign(
  { tx, organizationId, actorAccountId, asset, held, occurredAt }: Recording,
  request: Extract<MovementRequest, { kind: "assignment" }>,
) {
  const person = await findPerson(tx, organizationId, request.personId);
  refuse(assignmentRefusal(asHeld(asset, held !== null), person));
  const row = await tx.movement.create({
    data: {
      organizationId,
      operationId: request.operationId,
      ...(occurredAt && { occurredAt }),
      kind: STORED_KINDS.assignment,
      assetId: asset.id,
      personId: request.personId,
      dueOn: date(request.dueOn),
      note: request.note,
      actorAccountId,
    },
    select: SELECT,
  });
  await tx.assignment.create({
    data: {
      organizationId,
      assetId: asset.id,
      personId: request.personId,
      openedById: row.id,
      dueOn: date(request.dueOn),
    },
    select: { id: true },
  });
  await recordAudit(tx, {
    organizationId,
    actorAccountId,
    action: "movement.assigned",
    entityId: row.id,
    after: {
      assetId: asset.id,
      personId: request.personId,
      dueOn: request.dueOn,
    },
  });
  return view(row);
}

async function giveBack(
  { tx, organizationId, actorAccountId, asset, held, occurredAt }: Recording,
  request: Extract<MovementRequest, { kind: "return" }>,
) {
  const reason = returnRefusal(asHeld(asset, held !== null));
  // Whoever holds it is the assignment to close, so a hold always comes with one.
  if (reason !== null || held === null)
    throw new MovementRefused(reason ?? REFUSALS.NOT_ASSIGNED);
  const from = whereabouts(asset);
  // It goes back where it was kept unless a place or a cart is named, which
  // are the rules of any asset's whereabouts and inventario's.
  const to = request.to ?? from;
  if (request.to) await moveAsset(tx, organizationId, asset, request.to);
  const row = await tx.movement.create({
    data: {
      organizationId,
      operationId: request.operationId,
      ...(occurredAt && { occurredAt }),
      kind: STORED_KINDS.return,
      assetId: asset.id,
      fromPlaceId: from.placeId,
      fromContainerId: from.containerId,
      toPlaceId: to.placeId,
      toContainerId: to.containerId,
      note: request.note,
      actorAccountId,
    },
    select: SELECT,
  });
  await tx.assignment.update({
    where: { id: held.id },
    data: { closedById: row.id },
    select: { id: true },
  });
  await recordAudit(tx, {
    organizationId,
    actorAccountId,
    action: "movement.returned",
    entityId: row.id,
    before: from,
    after: { assetId: asset.id, personId: held.personId, ...to },
  });
  return view(row, held.personId);
}

async function transfer(
  { tx, organizationId, actorAccountId, asset, held, occurredAt }: Recording,
  request: Extract<MovementRequest, { kind: "transfer" }>,
) {
  refuse(transferRefusal(asHeld(asset, held !== null), request.to));
  const from = whereabouts(asset);
  await moveAsset(tx, organizationId, asset, request.to);
  const row = await tx.movement.create({
    data: {
      organizationId,
      operationId: request.operationId,
      ...(occurredAt && { occurredAt }),
      kind: STORED_KINDS.transfer,
      assetId: asset.id,
      fromPlaceId: from.placeId,
      fromContainerId: from.containerId,
      toPlaceId: request.to.placeId,
      toContainerId: request.to.containerId,
      note: request.note,
      actorAccountId,
    },
    select: SELECT,
  });
  await recordAudit(tx, {
    organizationId,
    actorAccountId,
    action: "movement.transferred",
    entityId: row.id,
    before: from,
    after: { assetId: asset.id, ...request.to },
  });
  return view(row);
}

/** The asset and who holds it, as a new movement of it must find them. */
async function recordingOf(
  tx: OrganizationTransaction,
  organizationId: string,
  actorAccountId: string,
  assetId: string,
  occurredAt: Date | null = null,
): Promise<Recording> {
  const asset = await readAssetPlacement(tx, organizationId, assetId);
  const held = await findHolder(tx, assetId);
  return { tx, organizationId, actorAccountId, asset, held, occurredAt };
}

/**
 * Refuse one done without signal when the asset's last movement is not the one
 * the phone knew: what it did was decided on what is no longer so. The order is
 * that of recording, so no clock is compared.
 */
async function assertNotMoved(
  tx: Pick<OrganizationTransaction, "movement">,
  assetId: string,
  after: string | null,
) {
  const last = await tx.movement.findFirst({
    where: { assetId },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    select: { operationId: true },
  });
  refuse((last?.operationId ?? null) === after ? null : REFUSALS.MOVED);
}

/**
 * Record the assignment of an asset inside a transaction of another module,
 * under the rules of `recordMovement`: with no day to bring it back and no
 * note. The transaction holds the organization's lock and has checked who
 * records it.
 */
export async function recordAssignment(
  tx: OrganizationTransaction,
  input: {
    organizationId: string;
    actorAccountId: string;
    assetId: string;
    personId: string;
    /** A new one for each assignment, unique in the organization. */
    operationId: string;
  },
): Promise<MovementView> {
  const { organizationId, actorAccountId, assetId } = input;
  const { personId, operationId } = input;
  return assign(
    await recordingOf(tx, organizationId, actorAccountId, assetId),
    {
      kind: "assignment",
      operationId,
      personId,
      dueOn: null,
      note: null,
    },
  );
}

/**
 * Record an assignment, a return or a transfer of the asset, all or nothing:
 * the change to the asset, the movement, the assignment and the audit happen
 * in one transaction. A retry with the same operation answers the movement
 * already recorded, and records nothing. The caller must authorize first; it
 * is checked again once locked.
 */
export async function recordMovement(
  db: PrismaClient,
  input: MovementInput,
  clock: Clock = systemClock,
): Promise<{ movement: MovementView; recorded: boolean }> {
  const { organizationId, actorAccountId, assetId } = input;
  const request = readMovement(input.fields, { id: canonicalUuid });
  const now = clock();
  const doneAt = readDoneAt(input.fields.secondsAgo, now);
  // One done without signal also says which movement of the asset was the last
  // the phone knew, or null when it knew of none.
  const after =
    doneAt === null || input.fields.after === null
      ? null
      : (canonicalUuid(input.fields.after) ?? undefined);
  if (!request || doneAt === undefined || after === undefined)
    throw new InvalidMovement();
  // The day it is due back is checked against the day it was handed over.
  const today = (doneAt ?? now).toISOString().slice(0, 10);
  const recording = inOrganization(
    db,
    organizationId,
    async (tx) => {
      await lockOrganization(tx, organizationId);
      await assertStillRecordsMovements(tx, organizationId, actorAccountId);
      // A retry is answered whatever has changed since: the asset may be held now.
      const earlier = await tx.movement.findFirst({
        where: { operationId: request.operationId },
        select: SELECT,
      });
      if (earlier) {
        if (!isSameRequest(stored(earlier), request, assetId))
          throw new OperationReused();
        const closed =
          earlier.kind === STORED_KINDS.return
            ? await tx.assignment.findFirst({
                where: { closedById: earlier.id },
                select: { personId: true },
              })
            : null;
        return {
          movement: view(earlier, closed?.personId ?? earlier.personId),
          recorded: false,
        };
      }
      // One refused and kept for review is never applied later, however it
      // is sent.
      await assertNotRefusedBefore(tx, request.operationId);
      // Only a new movement needs a due day that is not behind us: a retry of
      // one recorded yesterday asks for what it asked for.
      if (isPastDue(request, today)) throw new InvalidMovement();
      const found = await recordingOf(
        tx,
        organizationId,
        actorAccountId,
        assetId,
        doneAt,
      );
      if (doneAt !== null) await assertNotMoved(tx, assetId, after);
      const movement =
        request.kind === "assignment"
          ? await assign(found, request)
          : request.kind === "return"
            ? await giveBack(found, request)
            : await transfer(found, request);
      return { movement, recorded: true };
    },
    options,
  );
  try {
    return await recording;
  } catch (error) {
    // What was done without signal and the state of things refuses is kept.
    if (doneAt === null || request.kind === "transfer") throw error;
    const reason = keptReason(error);
    if (reason === null) throw error;
    const { operationId, note } = request;
    const kept = await keepForReview(db, {
      organizationId,
      actorAccountId,
      operationId,
      kind: request.kind,
      assetId,
      asked:
        request.kind === "assignment"
          ? { personId: request.personId, dueOn: request.dueOn, note }
          : { ...request.to, note },
      reason,
      occurredAt: doneAt,
    });
    throw kept ? new KeptForReview(reason, error) : error;
  }
}

/** Why the state of things refuses it, or null when it is something else. */
function keptReason(error: unknown): string | null {
  if (
    error instanceof MovementRefused ||
    error instanceof NotACart ||
    error instanceof NotContainable
  )
    return error.message;
  if (error instanceof AssetNotFound) return GONE.asset;
  if (error instanceof PersonNotFound) return GONE.person;
  if (error instanceof PlaceNotFound) return GONE.place;
  if (error instanceof ContainerNotFound) return GONE.container;
  return null;
}

/** Who holds an asset now, since when, and the day it is due back. */
export interface Holder {
  personId: string;
  since: string;
  dueOn: string | null;
}

/**
 * Who holds the asset and every movement it had, newest first. The asset must
 * exist; the caller must authorize first.
 */
export async function listMovements(
  db: PrismaClient,
  organizationId: string,
  assetId: string,
): Promise<{ holder: Holder | null; movements: MovementView[] }> {
  return inOrganization(
    db,
    organizationId,
    async (tx) => {
      await readAssetPlacement(tx, organizationId, assetId);
      const rows = await tx.movement.findMany({
        where: { assetId },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        select: SELECT,
      });
      const assignments = await tx.assignment.findMany({
        where: { assetId },
        select: {
          personId: true,
          openedById: true,
          closedById: true,
          dueOn: true,
        },
      });
      // A return has no person of its own: it is the one of the assignment it closes.
      const closedFor = new Map(
        assignments.flatMap(({ closedById, personId }) =>
          closedById ? [[closedById, personId] as const] : [],
        ),
      );
      const open = assignments.find(({ closedById }) => closedById === null);
      const opening = open && rows.find(({ id }) => id === open.openedById);
      return {
        holder:
          open && opening
            ? {
                personId: open.personId,
                since: happenedAt(opening),
                dueOn: day(open.dueOn),
              }
            : null,
        movements: rows.map((row) =>
          view(row, closedFor.get(row.id) ?? row.personId),
        ),
      };
    },
    WAIT_LIMITS,
  );
}

/** What a person holds: the asset, since when and the day it is due back. */
export interface Holding {
  assetId: string;
  code: string;
  name: string;
  since: string;
  dueOn: string | null;
}

/**
 * Every asset with what the app keeps of it to show it without signal: what
 * reading it and its history would say, all read at one instant. The caller
 * must authorize first.
 */
export async function listOfflineAssets(
  db: PrismaClient,
  organizationId: string,
) {
  return inOrganization(
    db,
    organizationId,
    async (tx) => {
      const assets = await readAssetsWithTokens(tx, organizationId);
      const open = await tx.assignment.findMany({
        where: { closedById: null },
        select: {
          assetId: true,
          personId: true,
          openedById: true,
          dueOn: true,
        },
      });
      const opened = await tx.movement.findMany({
        where: { id: { in: open.map(({ openedById }) => openedById) } },
        select: { id: true, createdAt: true, occurredAt: true },
      });
      // The last of each asset, in the order its history has.
      const last = await tx.movement.findMany({
        distinct: ["assetId"],
        orderBy: [{ assetId: "asc" }, { createdAt: "desc" }, { id: "desc" }],
        select: { assetId: true, operationId: true },
      });
      const since = new Map(opened.map((row) => [row.id, happenedAt(row)]));
      const holders = new Map(
        open.flatMap(({ assetId, personId, openedById, dueOn }) => {
          const at = since.get(openedById);
          return at
            ? [[assetId, { personId, since: at, dueOn: day(dueOn) }] as const]
            : [];
        }),
      );
      const operations = new Map(
        last.map(({ assetId, operationId }) => [assetId, operationId]),
      );
      return assets.map((asset) => ({
        ...asset,
        holder: holders.get(asset.id) ?? null,
        lastOperationId: operations.get(asset.id) ?? null,
      }));
    },
    { isolationLevel: "RepeatableRead", ...WAIT_LIMITS },
  );
}

/**
 * The assets the person holds now, the oldest assignment last. An inactive
 * person who still holds something shows it. The caller must authorize first.
 */
export async function listHoldings(
  db: PrismaClient,
  organizationId: string,
  personId: string,
): Promise<Holding[]> {
  return inOrganization(
    db,
    organizationId,
    async (tx) => {
      await findPerson(tx, organizationId, personId);
      const assignments = await tx.assignment.findMany({
        where: { personId, closedById: null },
        select: { assetId: true, openedById: true, dueOn: true },
      });
      if (assignments.length === 0) return [];
      const opened = await tx.movement.findMany({
        where: { id: { in: assignments.map(({ openedById }) => openedById) } },
        select: { id: true, createdAt: true, occurredAt: true },
      });
      const labels = await readAssetLabels(
        tx,
        organizationId,
        assignments.map(({ assetId }) => assetId),
      );
      const since = new Map(opened.map((row) => [row.id, happenedAt(row)]));
      return assignments
        .flatMap(({ assetId, openedById, dueOn }) => {
          const label = labels.find(({ id }) => id === assetId);
          const at = since.get(openedById);
          return label && at
            ? [
                {
                  assetId,
                  code: label.code,
                  name: label.name,
                  since: at,
                  dueOn: day(dueOn),
                },
              ]
            : [];
        })
        .sort(
          (first, second) =>
            second.since.localeCompare(first.since) ||
            second.assetId.localeCompare(first.assetId),
        );
    },
    WAIT_LIMITS,
  );
}
