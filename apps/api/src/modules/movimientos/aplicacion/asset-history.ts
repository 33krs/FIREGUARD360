// The history of an asset. Making one changes nothing, so it is not audited.
import type { PrismaClient } from "../../../generated/prisma/client";
import { systemClock, type Clock } from "../../../common/clock";
import {
  inOrganization,
  WAIT_LIMITS,
} from "../../../common/organization-scope";
import { readAsset } from "../../inventario";
import {
  calendarDayIn,
  inspectionsOfAsset,
  ordersOfAsset,
} from "../../mantenciones";
import { placePaths, readOrganizationName } from "../../organizaciones";
import type { AssetHistoryRenderer } from "../../reportes";
import type { Whereabouts } from "../dominio/movement";
import { listMovements } from "./movements";

const dayOf = (instant: string) => calendarDayIn(new Date(instant));

/**
 * The asset and everything recorded of it, as a PDF. A retired one keeps its
 * history. The caller must authorize first.
 */
export async function makeAssetHistory(
  db: PrismaClient,
  renderer: AssetHistoryRenderer,
  organizationId: string,
  assetId: string,
  clock: Clock = systemClock,
): Promise<Buffer> {
  const asset = await readAsset(db, organizationId, assetId);
  const { movements } = await listMovements(db, organizationId, assetId);
  const carts = movements.flatMap(({ from, to }) =>
    [from?.containerId, to?.containerId].flatMap((id) => id ?? []),
  );
  const holders = movements.flatMap(({ personId }) => personId ?? []);
  const found = await inOrganization(
    db,
    organizationId,
    async (tx) => ({
      organization: await readOrganizationName(tx, organizationId),
      category: await tx.category.findFirst({
        where: { id: asset.categoryId },
        select: { name: true },
      }),
      places: await tx.place.findMany({
        select: { id: true, name: true, parentId: true },
      }),
      carts: await tx.asset.findMany({
        where: { id: { in: carts } },
        select: { id: true, code: true },
      }),
      people: await tx.person.findMany({
        where: { id: { in: holders } },
        select: { id: true, name: true },
      }),
      orders: await ordersOfAsset(tx, assetId),
      inspections: await inspectionsOfAsset(tx, assetId),
    }),
    WAIT_LIMITS,
  );

  const pathOf = placePaths(found.places);
  const codes = new Map(found.carts.map(({ id, code }) => [id, code]));
  const names = new Map(found.people.map(({ id, name }) => [id, name]));
  const where = (at: Whereabouts | null) => {
    if (!at) return null;
    if (at.containerId) return `Carro ${codes.get(at.containerId) ?? "?"}`;
    return pathOf(at.placeId).join(" > ") || null;
  };

  return renderer.render({
    organization: found.organization,
    day: calendarDayIn(clock()),
    asset: {
      code: asset.code,
      name: asset.name,
      category: found.category?.name ?? "",
      brand: asset.brand,
      model: asset.model,
      serialNumber: asset.serialNumber,
      acquisitionDate: asset.acquisitionDate,
      state: asset.state,
    },
    decommission:
      asset.state === "DE_BAJA"
        ? {
            day: asset.decommissionedOn ?? null,
            reason: asset.decommissionReason ?? null,
          }
        : null,
    movements: movements.map((movement) => ({
      day: dayOf(movement.recordedAt),
      kind: movement.kind,
      person: names.get(movement.personId ?? "") ?? null,
      from: where(movement.from),
      to: where(movement.to),
      dueOn: movement.dueOn,
      note: movement.note,
    })),
    orders: found.orders.map((order) => ({
      openedOn: dayOf(order.openedAt),
      kind: order.kind,
      about: order.reason ?? `Plan: ${order.planName ?? ""}`,
      status: order.status,
      doneOn: order.doneOn,
    })),
    inspections: found.inspections.map(({ signature, outcome, results }) => ({
      day: dayOf(signature.signedAt),
      outcome,
      by: signature.name,
      role: signature.role,
      items: results,
    })),
  });
}
