import { Logger } from "@nestjs/common";
import type {
  AccessKind,
  Prisma,
  PrismaClient,
} from "../../../generated/prisma/client";

/**
 * Add to the access log. A login is added in its transaction, so nobody enters
 * without a record. It keeps no email: a lock on one with no account names
 * nobody.
 */
export async function recordAccess(
  tx: Pick<Prisma.TransactionClient, "accessEvent">,
  kind: AccessKind,
  accountId: string | null,
): Promise<void> {
  // createMany, as the API may not read back what it adds.
  await tx.accessEvent.createMany({ data: [{ kind, accountId }] });
}

/** What failed, by its codes only: a database's message can quote values. */
export function failureCode(error: unknown): string {
  const { code, name, meta } = (error ?? {}) as {
    code?: string;
    name?: string;
    meta?: { driverAdapterError?: { cause?: { originalCode?: string } } };
  };
  return [code ?? name, meta?.driverAdapterError?.cause?.originalCode]
    .filter(Boolean)
    .join(" ");
}

/**
 * Record what a security control did, once it took effect: a log that cannot be
 * written never leaves an email unlocked or a session open.
 */
export async function recordAccessAfter(
  db: Pick<PrismaClient, "accessEvent">,
  kind: AccessKind,
  accountId: string | null,
): Promise<void> {
  try {
    await recordAccess(db, kind, accountId);
  } catch (error) {
    const what = `A ${kind} was not recorded: ${failureCode(error)}`;
    Logger.error(what, "AccessLog");
  }
}

/** Delete the records older than 12 months. */
export async function purgeAccessEvents(
  db: Pick<PrismaClient, "$executeRaw">,
): Promise<void> {
  await db.$executeRaw`SELECT purge_access_events()`;
}
