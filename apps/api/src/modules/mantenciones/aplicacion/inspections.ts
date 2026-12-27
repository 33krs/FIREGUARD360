// An inspection: someone looks at an asset against the checklist of its
// category, answers each item, and signs. It is final once made. When a
// critical item is not met, in the same operation the asset goes into
// maintenance and a corrective order is opened (I-08).
import type {
  AssetState,
  InspectionOutcome,
  PrismaClient,
  UserRole,
} from "../../../generated/prisma/client";
import { systemClock, type Clock } from "../../../common/clock";
import { readDoneAt } from "../../../common/queued";
import {
  canonicalOrganizationId as canonicalUuid,
  inOrganization,
  WAIT_LIMITS,
  type OrganizationTransaction,
} from "../../../common/organization-scope";
import { recordAudits, type AuditEntry } from "../../auditoria";
import {
  answeredItems,
  assertNotRefusedBefore,
  GONE,
  keepForReview,
  KeptForReview,
} from "../../discrepancias";
import {
  assertStillRecordsInspections,
  lockOrganization,
} from "../../organizaciones";
import {
  assess,
  failureReason,
  readInspection as readRequest,
  readInspectionQuery,
  areItems,
  readShownItems,
  storedItems,
  storedResults,
  type ItemResult,
} from "../dominio/inspection";
import { encodeCursor } from "../dominio/order";
import { enterMaintenance } from "./orders";
import {
  InspectionNotFound,
  InvalidMaintenance,
  MaintenanceAssetNotFound,
  MaintenanceRefused,
  REFUSALS,
} from "./refusals";
import { options } from "./records";

/** How many inspections a page of the list holds. */
const LISTED = 50;

const SELECT = {
  id: true,
  assetId: true,
  inspectorAccountId: true,
  inspectorRole: true,
  outcome: true,
  results: true,
  correctiveOrderId: true,
  inspectedAt: true,
} as const;

interface Row {
  id: string;
  assetId: string;
  inspectorAccountId: string;
  inspectorRole: UserRole;
  outcome: InspectionOutcome;
  results: unknown;
  correctiveOrderId: string | null;
  inspectedAt: Date;
}

/**
 * An inspection as the API answers it. The signature is who made it, with the
 * role they had and the server's time. The name is the one of the person linked
 * to the account today, which is none when there is no such person: it is not
 * copied into the inspection, so it can be erased.
 */
export interface InspectionView {
  id: string;
  assetId: string;
  assetCode: string;
  assetName: string;
  outcome: InspectionOutcome;
  results: ItemResult[];
  /** The order a failed critical item opened. */
  correctiveOrderId: string | null;
  signature: {
    role: UserRole;
    name: string | null;
    /** The server's time, as an instant. */
    signedAt: string;
  };
}

/** The inspections, with the code and name of their assets and who signed. */
async function labelled(
  tx: Pick<OrganizationTransaction, "asset" | "user" | "person">,
  rows: readonly Row[],
): Promise<InspectionView[]> {
  const assetIds = [...new Set(rows.map(({ assetId }) => assetId))];
  const accountIds = [
    ...new Set(rows.map(({ inspectorAccountId }) => inspectorAccountId)),
  ];
  const assets =
    assetIds.length === 0
      ? []
      : await tx.asset.findMany({
          where: { id: { in: assetIds } },
          select: { id: true, code: true, name: true },
        });
  const members =
    accountIds.length === 0
      ? []
      : await tx.user.findMany({
          where: { accountId: { in: accountIds } },
          select: { id: true, accountId: true },
        });
  const people =
    members.length === 0
      ? []
      : await tx.person.findMany({
          where: { userId: { in: members.map(({ id }) => id) } },
          select: { userId: true, name: true },
        });
  return rows.map((row) => {
    const asset = assets.find(({ id }) => id === row.assetId);
    const member = members.find(
      ({ accountId }) => accountId === row.inspectorAccountId,
    );
    return {
      id: row.id,
      assetId: row.assetId,
      assetCode: asset?.code ?? "",
      assetName: asset?.name ?? "",
      outcome: row.outcome,
      results: storedResults(row.results),
      correctiveOrderId: row.correctiveOrderId,
      signature: {
        role: row.inspectorRole,
        name: people.find(({ userId }) => userId === member?.id)?.name ?? null,
        signedAt: row.inspectedAt.toISOString(),
      },
    };
  });
}

/** Every inspection an asset had, newest first, for its history. */
export async function inspectionsOfAsset(
  tx: Pick<OrganizationTransaction, "asset" | "inspection" | "person" | "user">,
  assetId: string,
): Promise<InspectionView[]> {
  const rows = await tx.inspection.findMany({
    where: { assetId },
    orderBy: [{ inspectedAt: "desc" }, { id: "desc" }],
    select: SELECT,
  });
  return labelled(tx, rows);
}

/**
 * Record an inspection: `operationId` (the client's, so that a retry is one
 * inspection), `assetId`, the `version` of the checklist that was read and
 * `results`, one `{ answer, note }` for each item in order, where `answer` is
 * `CUMPLE`, `NO_CUMPLE` or `NO_APLICA` and a note is required for what is not
 * met. It is signed by the account that records it. The caller must authorize
 * first; it is checked again once locked.
 */
export async function recordInspection(
  db: PrismaClient,
  input: {
    organizationId: string;
    /** Who signs it, taken from their authenticated session. */
    actorAccountId: string;
    fields: Readonly<Record<string, unknown>>;
  },
  clock: Clock = systemClock,
): Promise<InspectionView> {
  const { organizationId, actorAccountId } = input;
  const request = readRequest(input.fields, { id: canonicalUuid });
  const now = clock();
  const doneAt = readDoneAt(input.fields.secondsAgo, now);
  // One done without signal also says the items it answered: by the time it
  // arrives the asset may have another checklist, with the same version.
  const shown = doneAt ? readShownItems(input.fields.items) : null;
  if (!request || doneAt === undefined || (doneAt && !shown))
    throw new InvalidMaintenance();
  const signing = inOrganization(
    db,
    organizationId,
    async (tx) => {
      await lockOrganization(tx, organizationId);
      const { role } = await assertStillRecordsInspections(
        tx,
        organizationId,
        actorAccountId,
      );
      // A retry finds what the first try made, whatever has happened since.
      const earlier = await tx.inspection.findFirst({
        where: { operationId: request.operationId },
        select: SELECT,
      });
      if (earlier) {
        if (
          earlier.assetId !== request.assetId ||
          earlier.inspectorAccountId !== actorAccountId
        )
          throw new MaintenanceRefused(REFUSALS.OPERATION_REUSED);
        return (await labelled(tx, [earlier]))[0];
      }
      // One refused and kept for review is never applied later, however it
      // is sent.
      await assertNotRefusedBefore(tx, request.operationId);
      const asset = await tx.asset.findFirst({
        where: { id: request.assetId, organizationId, deletedAt: null },
        select: { id: true, categoryId: true, state: true },
      });
      if (!asset) throw new MaintenanceAssetNotFound();
      if (asset.state === "DE_BAJA")
        throw new MaintenanceRefused(REFUSALS.ASSET_DECOMMISSIONED);
      const checklist = await tx.checklist.findFirst({
        where: { categoryId: asset.categoryId, organizationId },
        select: { items: true, version: true },
      });
      if (!checklist) throw new MaintenanceRefused(REFUSALS.NO_CHECKLIST);
      const items = storedItems(checklist.items);
      if (
        checklist.version !== request.version ||
        (shown && !areItems(items, shown))
      )
        throw new MaintenanceRefused(REFUSALS.CHECKLIST_CHANGED);
      const found = assess(items, request.answers);
      if (!found) throw new InvalidMaintenance();
      const audits: AuditEntry[] = [];
      let order: { id: string } | null = null;
      let assetState: AssetState = asset.state;
      if (found.outcome === "REPROBADA") {
        order = await tx.workOrder.create({
          data: {
            organizationId,
            assetId: asset.id,
            kind: "CORRECTIVA",
            reason: failureReason(found.failures),
            openedByAccountId: actorAccountId,
          },
          select: { id: true },
        });
        assetState = await enterMaintenance(tx, asset.id, asset.state);
        audits.push({
          organizationId,
          actorAccountId,
          action: "work_order.opened",
          entityId: order.id,
          after: {
            assetId: asset.id,
            kind: "CORRECTIVA",
            planId: null,
            assetState,
          },
        });
      }
      const row = await tx.inspection.create({
        data: {
          organizationId,
          operationId: request.operationId,
          assetId: asset.id,
          inspectorAccountId: actorAccountId,
          inspectorRole: role,
          outcome: found.outcome,
          results: found.results,
          correctiveOrderId: order?.id ?? null,
          // One done without signal is dated when it was done.
          ...(doneAt && { inspectedAt: doneAt, receivedAt: now }),
        },
        select: SELECT,
      });
      audits.unshift({
        organizationId,
        actorAccountId,
        action: "inspection.recorded",
        entityId: row.id,
        after: {
          assetId: asset.id,
          outcome: found.outcome,
          correctiveOrderId: order?.id ?? null,
        },
      });
      await recordAudits(tx, audits);
      return (await labelled(tx, [row]))[0];
    },
    options,
  );
  try {
    return await signing;
  } catch (error) {
    // What was done without signal and the state of things refuses is kept.
    if (doneAt === null) throw error;
    const reason = keptReason(error);
    if (reason === null) throw error;
    const kept = await keepForReview(db, {
      organizationId,
      actorAccountId,
      operationId: request.operationId,
      kind: "inspection",
      assetId: request.assetId,
      asked: {
        results: answeredItems(input.fields.items, request.answers),
      },
      reason,
      occurredAt: doneAt,
    });
    throw kept ? new KeptForReview(reason, error) : error;
  }
}

/** Why the state of things refuses it, or null when it is something else. */
function keptReason(error: unknown): string | null {
  if (error instanceof MaintenanceAssetNotFound) return GONE.asset;
  return error instanceof MaintenanceRefused &&
    error.message !== REFUSALS.OPERATION_REUSED.message
    ? error.message
    : null;
}

/**
 * A page of the inspections of the organization, newest first: `assetId` and
 * `cursor`; what is not known is ignored. `nextCursor` is where the following
 * page starts, or null.
 */
export async function listInspections(
  db: PrismaClient,
  organizationId: string,
  sent: Readonly<Record<string, unknown>> = {},
): Promise<{ inspections: InspectionView[]; nextCursor: string | null }> {
  const query = readInspectionQuery(sent, { id: canonicalUuid });
  if (!query) throw new InvalidMaintenance();
  const { cursor } = query;
  const { rows, inspections } = await inOrganization(
    db,
    organizationId,
    async (tx) => {
      const found = await tx.inspection.findMany({
        where: {
          ...(query.assetId && { assetId: query.assetId }),
          ...(cursor && {
            AND: [
              {
                OR: [
                  { inspectedAt: { lt: cursor.at } },
                  { inspectedAt: cursor.at, id: { lt: cursor.id } },
                ],
              },
            ],
          }),
        },
        orderBy: [{ inspectedAt: "desc" }, { id: "desc" }],
        // One more than the page tells whether there is a next one.
        take: LISTED + 1,
        select: SELECT,
      });
      return {
        rows: found,
        inspections: await labelled(tx, found.slice(0, LISTED)),
      };
    },
    WAIT_LIMITS,
  );
  const last = rows.length > LISTED ? rows[LISTED - 1] : undefined;
  return {
    inspections,
    nextCursor: last ? encodeCursor(last.inspectedAt, last.id) : null,
  };
}

/** One inspection of the organization. */
export async function readInspection(
  db: PrismaClient,
  organizationId: string,
  inspectionId: string,
): Promise<InspectionView> {
  return inOrganization(
    db,
    organizationId,
    async (tx) => {
      const row = await tx.inspection.findFirst({
        where: { id: inspectionId, organizationId },
        select: SELECT,
      });
      if (!row) throw new InspectionNotFound();
      return (await labelled(tx, [row]))[0];
    },
    WAIT_LIMITS,
  );
}
