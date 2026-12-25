import type {
  AssetState,
  PrismaClient,
} from "../../../generated/prisma/client";
import { systemClock, type Clock } from "../../../common/clock";
import {
  canonicalOrganizationId as canonicalUuid,
  inOrganization,
  WAIT_LIMITS,
  type OrganizationTransaction,
} from "../../../common/organization-scope";
import { recordAudit } from "../../auditoria";
import {
  assertStillManagesMaintenance,
  lockOrganization,
} from "../../organizaciones";
import { calendarDayIn, isFutureDay } from "../dominio/dates";
import { covers } from "../dominio/due";
import {
  encodeCursor,
  KIND_NAMES,
  readCompletion,
  readOrder as readOrderRequest,
  readOrderQuery,
  STATUS_NAMES,
  STORED_KINDS,
  type StoredKind,
  type StoredStatus,
} from "../dominio/order";
import {
  InvalidMaintenance,
  MaintenanceAssetNotFound,
  MaintenanceRefused,
  OrderNotFound,
  PlanNotFound,
  REFUSALS,
} from "./refusals";
import { date, day, options } from "./records";

/** How many orders a page of the list holds. */
const LISTED = 50;

const SELECT = {
  id: true,
  assetId: true,
  kind: true,
  planId: true,
  reason: true,
  status: true,
  doneOn: true,
  openedAt: true,
  closedAt: true,
} as const;

interface Row {
  id: string;
  assetId: string;
  kind: StoredKind;
  planId: string | null;
  reason: string | null;
  status: StoredStatus;
  doneOn: Date | null;
  openedAt: Date;
  closedAt: Date | null;
}

/**
 * An order as the API answers it. Who opened it and who closed it are kept and
 * audited, but not answered.
 */
export interface OrderView {
  id: string;
  kind: (typeof KIND_NAMES)[StoredKind];
  status: (typeof STATUS_NAMES)[StoredStatus];
  assetId: string;
  assetCode: string;
  assetName: string;
  /** What a preventive order is for; a corrective one has none. */
  planId: string | null;
  planName: string | null;
  /** What a corrective order is for; a preventive one has none. */
  reason: string | null;
  /** `YYYY-MM-DD`, once it was carried out. */
  doneOn: string | null;
  openedAt: string;
  closedAt: string | null;
}

/** The orders, with the code and the name of their assets and plans. */
async function labelled(
  tx: Pick<OrganizationTransaction, "asset" | "maintenancePlan">,
  rows: readonly Row[],
): Promise<OrderView[]> {
  const assetIds = [...new Set(rows.map(({ assetId }) => assetId))];
  const planIds = [...new Set(rows.flatMap(({ planId }) => planId ?? []))];
  const assets =
    assetIds.length === 0
      ? []
      : await tx.asset.findMany({
          where: { id: { in: assetIds } },
          select: { id: true, code: true, name: true },
        });
  const plans =
    planIds.length === 0
      ? []
      : await tx.maintenancePlan.findMany({
          where: { id: { in: planIds } },
          select: { id: true, name: true },
        });
  return rows.map((row) => {
    const asset = assets.find(({ id }) => id === row.assetId);
    return {
      id: row.id,
      kind: KIND_NAMES[row.kind],
      status: STATUS_NAMES[row.status],
      assetId: row.assetId,
      assetCode: asset?.code ?? "",
      assetName: asset?.name ?? "",
      planId: row.planId,
      planName: plans.find(({ id }) => id === row.planId)?.name ?? null,
      reason: row.reason,
      doneOn: row.doneOn && day(row.doneOn),
      openedAt: row.openedAt.toISOString(),
      closedAt: row.closedAt && row.closedAt.toISOString(),
    };
  });
}

/** Every order an asset had, newest first, for its history. */
export async function ordersOfAsset(
  tx: Pick<OrganizationTransaction, "asset" | "maintenancePlan" | "workOrder">,
  assetId: string,
): Promise<OrderView[]> {
  const rows = await tx.workOrder.findMany({
    where: { assetId },
    orderBy: [{ openedAt: "desc" }, { id: "desc" }],
    select: SELECT,
  });
  return labelled(tx, rows);
}

/** What the audit keeps of an order: what it is for, never its reason. */
const state = (row: Row, assetState: AssetState) => ({
  assetId: row.assetId,
  kind: row.kind,
  planId: row.planId,
  assetState,
});

/** The order, which is not found when it is of another organization. */
async function findOrder(
  tx: Pick<OrganizationTransaction, "workOrder">,
  organizationId: string,
  orderId: string,
): Promise<Row> {
  const row = await tx.workOrder.findFirst({
    where: { id: orderId, organizationId },
    select: SELECT,
  });
  if (!row) throw new OrderNotFound();
  return row;
}

/**
 * The state an asset is left in when an order of it is opened: in maintenance.
 * Call with the organization locked.
 */
export async function enterMaintenance(
  tx: Pick<OrganizationTransaction, "asset">,
  assetId: string,
  current: AssetState,
): Promise<AssetState> {
  if (current === "EN_MANTENCION") return current;
  await tx.asset.update({
    where: { id: assetId },
    data: { state: "EN_MANTENCION" },
    select: { id: true },
  });
  return "EN_MANTENCION";
}

/**
 * The state an asset is left in when an order of it is closed: back in
 * operation when it was the last one open. Call with the organization locked,
 * after the order is closed.
 */
async function leaveMaintenance(
  tx: Pick<OrganizationTransaction, "asset" | "workOrder">,
  organizationId: string,
  assetId: string,
): Promise<AssetState> {
  const asset = await tx.asset.findFirst({
    where: { id: assetId, organizationId },
    select: { state: true },
  });
  if (!asset) throw new MaintenanceAssetNotFound();
  if (asset.state !== "EN_MANTENCION") return asset.state;
  const open = await tx.workOrder.findFirst({
    where: { assetId, status: "ABIERTA" },
    select: { id: true },
  });
  if (open) return asset.state;
  await tx.asset.update({
    where: { id: assetId },
    data: { state: "OPERATIVO" },
    select: { id: true },
  });
  return "OPERATIVO";
}

interface OrderChange {
  organizationId: string;
  /** Who changes it, taken from their authenticated session. */
  actorAccountId: string;
}

/**
 * Open an order, or record it as already carried out when it has a day: a past
 * one or today in America/Santiago, never a future one. Opening it puts the
 * asset in maintenance; recording it as done leaves the state as it is, since it
 * was never open. The caller must authorize first; it is checked again once
 * locked.
 */
export async function createOrder(
  db: PrismaClient,
  input: OrderChange & { fields: Readonly<Record<string, unknown>> },
  clock: Clock = systemClock,
): Promise<OrderView> {
  const { organizationId, actorAccountId } = input;
  const request = readOrderRequest(input.fields, { id: canonicalUuid });
  if (!request) throw new InvalidMaintenance();
  const { doneOn } = request;
  if (doneOn !== null && isFutureDay(doneOn, calendarDayIn(clock())))
    throw new InvalidMaintenance();
  return inOrganization(
    db,
    organizationId,
    async (tx) => {
      await lockOrganization(tx, organizationId);
      await assertStillManagesMaintenance(tx, organizationId, actorAccountId);
      const asset = await tx.asset.findFirst({
        where: { id: request.assetId, organizationId, deletedAt: null },
        select: { id: true, categoryId: true, state: true },
      });
      if (!asset) throw new MaintenanceAssetNotFound();
      if (asset.state === "DE_BAJA")
        throw new MaintenanceRefused(REFUSALS.ASSET_DECOMMISSIONED);
      if (request.kind === "preventive") {
        const plan = await tx.maintenancePlan.findFirst({
          where: { id: request.planId, organizationId },
          select: { categoryId: true, assetId: true, active: true },
        });
        if (!plan) throw new PlanNotFound();
        if (!plan.active) throw new MaintenanceRefused(REFUSALS.PLAN_ARCHIVED);
        if (!covers(plan, asset))
          throw new MaintenanceRefused(REFUSALS.NOT_COVERED);
      }
      const row = await tx.workOrder.create({
        data: {
          organizationId,
          assetId: asset.id,
          kind: STORED_KINDS[request.kind],
          ...(request.kind === "preventive"
            ? { planId: request.planId }
            : { reason: request.reason }),
          openedByAccountId: actorAccountId,
          ...(doneOn !== null && {
            status: "REALIZADA" as const,
            doneOn: date(doneOn),
            closedAt: clock(),
            closedByAccountId: actorAccountId,
          }),
        },
        select: SELECT,
      });
      const assetState =
        doneOn === null
          ? await enterMaintenance(tx, asset.id, asset.state)
          : asset.state;
      await recordAudit(
        tx,
        doneOn === null
          ? {
              organizationId,
              actorAccountId,
              action: "work_order.opened",
              entityId: row.id,
              after: state(row, assetState),
            }
          : {
              organizationId,
              actorAccountId,
              action: "work_order.done",
              entityId: row.id,
              after: { ...state(row, assetState), doneOn },
            },
      );
      return (await labelled(tx, [row]))[0];
    },
    options,
  );
}

/**
 * Mark an open order as carried out, on the day sent (a past one or today, in
 * America/Santiago, never a future one) or today. When it was the last one open
 * the asset goes back to operation. A closed order is final. The caller must
 * authorize first; it is checked again once locked.
 */
export async function completeOrder(
  db: PrismaClient,
  input: OrderChange & {
    orderId: string;
    fields: Readonly<Record<string, unknown>>;
  },
  clock: Clock = systemClock,
): Promise<OrderView> {
  const { organizationId, actorAccountId, orderId } = input;
  const completion = readCompletion(input.fields);
  if (!completion) throw new InvalidMaintenance();
  const today = calendarDayIn(clock());
  const doneOn = completion.doneOn ?? today;
  if (isFutureDay(doneOn, today)) throw new InvalidMaintenance();
  return inOrganization(
    db,
    organizationId,
    async (tx) => {
      await lockOrganization(tx, organizationId);
      await assertStillManagesMaintenance(tx, organizationId, actorAccountId);
      const current = await findOrder(tx, organizationId, orderId);
      if (current.status !== "ABIERTA")
        throw new MaintenanceRefused(REFUSALS.ORDER_CLOSED);
      const row = await tx.workOrder.update({
        where: { id: orderId },
        data: {
          status: "REALIZADA",
          doneOn: date(doneOn),
          closedAt: clock(),
          closedByAccountId: actorAccountId,
        },
        select: SELECT,
      });
      const assetState = await leaveMaintenance(
        tx,
        organizationId,
        row.assetId,
      );
      await recordAudit(tx, {
        organizationId,
        actorAccountId,
        action: "work_order.done",
        entityId: orderId,
        after: { ...state(row, assetState), doneOn },
      });
      return (await labelled(tx, [row]))[0];
    },
    options,
  );
}

/**
 * Cancel an open order: it moves no plan's day. When it was the last one open
 * the asset goes back to operation. A closed order is final. The caller must
 * authorize first; it is checked again once locked.
 */
export async function cancelOrder(
  db: PrismaClient,
  input: OrderChange & { orderId: string },
  clock: Clock = systemClock,
): Promise<OrderView> {
  const { organizationId, actorAccountId, orderId } = input;
  return inOrganization(
    db,
    organizationId,
    async (tx) => {
      await lockOrganization(tx, organizationId);
      await assertStillManagesMaintenance(tx, organizationId, actorAccountId);
      const current = await findOrder(tx, organizationId, orderId);
      if (current.status !== "ABIERTA")
        throw new MaintenanceRefused(REFUSALS.ORDER_CLOSED);
      const row = await tx.workOrder.update({
        where: { id: orderId },
        data: {
          status: "ANULADA",
          closedAt: clock(),
          closedByAccountId: actorAccountId,
        },
        select: SELECT,
      });
      const assetState = await leaveMaintenance(
        tx,
        organizationId,
        row.assetId,
      );
      await recordAudit(tx, {
        organizationId,
        actorAccountId,
        action: "work_order.cancelled",
        entityId: orderId,
        after: state(row, assetState),
      });
      return (await labelled(tx, [row]))[0];
    },
    options,
  );
}

/**
 * A page of the orders of the organization, newest first: `status` (`open`,
 * `done` or `cancelled`), `assetId`, `planId` and `cursor`; what is not known is
 * ignored. `nextCursor` is where the following page starts, or null.
 */
export async function listOrders(
  db: PrismaClient,
  organizationId: string,
  sent: Readonly<Record<string, unknown>> = {},
): Promise<{ orders: OrderView[]; nextCursor: string | null }> {
  const query = readOrderQuery(sent, { id: canonicalUuid });
  if (!query) throw new InvalidMaintenance();
  const { cursor } = query;
  const { rows, orders } = await inOrganization(
    db,
    organizationId,
    async (tx) => {
      const found = await tx.workOrder.findMany({
        where: {
          ...(query.status && { status: query.status }),
          ...(query.assetId && { assetId: query.assetId }),
          ...(query.planId && { planId: query.planId }),
          ...(cursor && {
            AND: [
              {
                OR: [
                  { openedAt: { lt: cursor.openedAt } },
                  { openedAt: cursor.openedAt, id: { lt: cursor.id } },
                ],
              },
            ],
          }),
        },
        orderBy: [{ openedAt: "desc" }, { id: "desc" }],
        // One more than the page tells whether there is a next one.
        take: LISTED + 1,
        select: SELECT,
      });
      const page = found.slice(0, LISTED);
      return { rows: found, orders: await labelled(tx, page) };
    },
    WAIT_LIMITS,
  );
  const last = rows.length > LISTED ? rows[LISTED - 1] : undefined;
  return {
    orders,
    nextCursor: last ? encodeCursor(last.openedAt, last.id) : null,
  };
}

/** One order of the organization. */
export async function readOrder(
  db: PrismaClient,
  organizationId: string,
  orderId: string,
): Promise<OrderView> {
  return inOrganization(
    db,
    organizationId,
    async (tx) =>
      (await labelled(tx, [await findOrder(tx, organizationId, orderId)]))[0],
    WAIT_LIMITS,
  );
}
