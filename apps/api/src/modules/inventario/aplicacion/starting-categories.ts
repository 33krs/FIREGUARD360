import type { Prisma } from "../../../generated/prisma/client";
import { categoryNameKey, STARTING_CATEGORIES } from "../dominio/category";

/**
 * Give a new organization its starting list. Call inside the transaction that
 * creates it, so both happen or neither. It is part of that creation, which is
 * already recorded, so it adds no audit records of its own.
 */
export async function seedStartingCategories(
  tx: Pick<Prisma.TransactionClient, "category">,
  organizationId: string,
): Promise<void> {
  await tx.category.createMany({
    data: STARTING_CATEGORIES.map(({ group, name }) => ({
      organizationId,
      group,
      name,
      nameKey: categoryNameKey(name),
    })),
  });
}
