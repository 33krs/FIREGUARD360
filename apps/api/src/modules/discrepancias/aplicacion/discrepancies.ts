// Keeping what was refused, listing what is not yet reviewed, and marking one
// as reviewed. Reviewing records nothing else: what has to be corrected is
// recorded by hand.
import type { Prisma, PrismaClient } from "../../../generated/prisma/client";
import { systemClock, type Clock } from "../../../common/clock";
import {
  inOrganization,
  WAIT_LIMITS,
  type OrganizationTransaction,
} from "../../../common/organization-scope";
import { recordAudit } from "../../auditoria";
import {
  assertStillManagesInventory,
  lockOrganization,
} from "../../organizaciones";
import {
  DISCREPANCY_KINDS,
  KeptForReview,
  KIND_NAMES,
  type Asked,
  type DiscrepancyKind,
} from "../dominio/discrepancy";

/** How many the list holds: reviewing them shows the ones behind. */
const LISTED = 100;

const options = {
  isolationLevel: "ReadCommitted" as const,
  ...WAIT_LIMITS,
};

export class DiscrepancyNotFound extends Error {}

/** Refuse again what was refused and kept under this operation. */
export async function assertNotRefusedBefore(
  tx: Pick<OrganizationTransaction, "discrepancy">,
  operationId: string,
): Promise<void> {
  const kept = await tx.discrepancy.findFirst({
    where: { operationId },
    select: { reason: true },
  });
  if (kept) throw new KeptForReview(kept.reason);
}

export interface Refused {
  organizationId: string;
  actorAccountId: string;
  operationId: string;
  kind: DiscrepancyKind;
  assetId: string;
  asked: Asked;
  reason: string;
  occurredAt: Date;
}

/**
 * Keep a refused action for review, and say whether it is kept: not when it was
 * recorded meanwhile, nor when the asset never was one of the organization.
 */
export async function keepForReview(
  db: PrismaClient,
  refused: Refused,
): Promise<boolean> {
  const { organizationId, actorAccountId, operationId, assetId } = refused;
  const kind = DISCREPANCY_KINDS[refused.kind];
  return inOrganization(
    db,
    organizationId,
    async (tx) => {
      await lockOrganization(tx, organizationId);
      const where = { operationId };
      const select = { id: true };
      const recorded =
        refused.kind === "inspection"
          ? await tx.inspection.findFirst({ where, select })
          : await tx.movement.findFirst({ where, select });
      if (recorded) return false;
      if (await tx.discrepancy.findFirst({ where, select })) return true;
      const asset = await tx.asset.findFirst({
        where: { id: assetId },
        select,
      });
      const member = await tx.user.findUnique({
        where: {
          organizationId_accountId: {
            organizationId,
            accountId: actorAccountId,
          },
        },
        select: { role: true },
      });
      if (!asset || !member) return false;
      const { id } = await tx.discrepancy.create({
        data: {
          organizationId,
          operationId,
          actorAccountId,
          actorRole: member.role,
          kind,
          assetId,
          // Plain data, as JSON keeps it.
          asked: { ...refused.asked } as Prisma.InputJsonValue,
          reason: refused.reason,
          occurredAt: refused.occurredAt,
        },
        select,
      });
      await recordAudit(tx, {
        organizationId,
        actorAccountId,
        action: "discrepancy.recorded",
        entityId: id,
        after: { assetId, kind },
      });
      return true;
    },
    options,
  );
}

const present = (ids: (string | null | undefined)[]) => [
  ...new Set(ids.filter((id): id is string => typeof id === "string")),
];

const cartName = (cart: { code: string; name: string }) =>
  `${cart.code} ${cart.name}`;

/** The ones not yet reviewed, from the one that has waited longest. */
export async function listDiscrepancies(
  db: PrismaClient,
  organizationId: string,
) {
  return inOrganization(db, organizationId, async (tx) => {
    const rows = await tx.discrepancy.findMany({
      where: { closedAt: null },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      take: LISTED,
    });
    // Written by this module only, with what was read of each request.
    const asked = rows.map((row) => row.asked as Asked);
    const assets = await tx.asset.findMany({
      where: {
        id: {
          in: present([
            ...rows.map(({ assetId }) => assetId),
            ...asked.map(({ containerId }) => containerId),
          ]),
        },
      },
      select: { id: true, code: true, name: true },
    });
    const places = await tx.place.findMany({
      where: { id: { in: present(asked.map(({ placeId }) => placeId)) } },
      select: { id: true, name: true },
    });
    const members = await tx.user.findMany({
      where: {
        accountId: {
          in: present(rows.map(({ actorAccountId }) => actorAccountId)),
        },
      },
      select: { id: true, accountId: true },
    });
    const people = await tx.person.findMany({
      where: {
        OR: [
          { id: { in: present(asked.map(({ personId }) => personId)) } },
          { userId: { in: members.map(({ id }) => id) } },
        ],
      },
      select: { id: true, userId: true, name: true },
    });
    return rows.map((row, index) => {
      const { personId, placeId, containerId, dueOn, note, results } =
        asked[index];
      const asset = assets.find(({ id }) => id === row.assetId);
      const cart = assets.find(({ id }) => id === containerId);
      const member = members.find(
        ({ accountId }) => accountId === row.actorAccountId,
      );
      return {
        id: row.id,
        kind: KIND_NAMES[row.kind],
        asset: {
          id: row.assetId,
          code: asset?.code ?? "",
          name: asset?.name ?? "",
        },
        reason: row.reason,
        occurredAt: row.occurredAt.toISOString(),
        receivedAt: row.createdAt.toISOString(),
        by: {
          name:
            people.find(({ userId }) => member && userId === member.id)?.name ??
            null,
          role: row.actorRole,
        },
        asked: {
          person: people.find(({ id }) => id === personId)?.name ?? null,
          destination: cart
            ? cartName(cart)
            : (places.find(({ id }) => id === placeId)?.name ?? null),
          dueOn: dueOn ?? null,
          note: note ?? null,
          results: results ?? null,
        },
      };
    });
  });
}

/** Mark one as reviewed; one already reviewed stays as it was. */
export async function closeDiscrepancy(
  db: PrismaClient,
  input: {
    organizationId: string;
    /** Who reviews, taken from their authenticated session. */
    actorAccountId: string;
    id: string;
  },
  clock: Clock = systemClock,
): Promise<void> {
  const { organizationId, actorAccountId, id } = input;
  await inOrganization(
    db,
    organizationId,
    async (tx) => {
      await lockOrganization(tx, organizationId);
      await assertStillManagesInventory(tx, organizationId, actorAccountId);
      const found = await tx.discrepancy.findFirst({
        where: { id },
        select: { assetId: true, kind: true, closedAt: true },
      });
      if (!found) throw new DiscrepancyNotFound();
      if (found.closedAt) return;
      await tx.discrepancy.update({
        where: { organizationId_id: { organizationId, id } },
        data: { closedAt: clock(), closedByAccountId: actorAccountId },
        select: { id: true },
      });
      await recordAudit(tx, {
        organizationId,
        actorAccountId,
        action: "discrepancy.closed",
        entityId: id,
        after: { assetId: found.assetId, kind: found.kind },
      });
    },
    options,
  );
}
