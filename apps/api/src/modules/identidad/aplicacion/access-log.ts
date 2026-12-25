import type {
  AccessKind,
  Prisma,
  PrismaClient,
} from "../../../generated/prisma/client";

/**
 * Add to the access log, in the transaction of what happened, so both happen or
 * neither. It keeps no email: a lock on one with no account names nobody.
 */
export async function recordAccess(
  tx: Pick<Prisma.TransactionClient, "accessEvent">,
  kind: AccessKind,
  accountId: string | null,
): Promise<void> {
  // createMany, as the API may not read back what it adds.
  await tx.accessEvent.createMany({ data: [{ kind, accountId }] });
}

/** Delete the records older than 12 months. */
export async function purgeAccessEvents(
  db: Pick<PrismaClient, "$executeRaw">,
): Promise<void> {
  await db.$executeRaw`SELECT purge_access_events()`;
}
