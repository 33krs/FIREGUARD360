import type { PrismaClient } from "../../../generated/prisma/client";
import { recordAudit } from "../../auditoria";
import {
  assertStillManagesInventory,
  lockOrganization,
} from "../../organizaciones";
import {
  inOrganization,
  WAIT_LIMITS,
  type OrganizationTransaction,
} from "../../../common/organization-scope";
import {
  categoryName,
  categoryNameKey,
  type AssetGroupName,
} from "../dominio/category";

/** The text cannot be a name; see `common/display-name`. */
export class InvalidCategoryName extends Error {}

/** The organization has no category with that identifier. */
export class CategoryNotFound extends Error {}

/** Another category of the organization has that name, ignoring case. */
export class CategoryNameTaken extends Error {
  constructor() {
    super("A category with that name already exists");
  }
}

// Read committed: each check made after the lock must see what the previous
// holder committed.
const options = { isolationLevel: "ReadCommitted" as const };

const SELECT = { id: true, group: true, name: true } as const;

function validName(raw: string): string {
  const name = categoryName(raw);
  if (name === null) throw new InvalidCategoryName();
  return name;
}

/** Call with the organization locked, so no one takes the name meanwhile. */
async function assertNameFree(
  tx: Pick<OrganizationTransaction, "category">,
  nameKey: string,
  categoryId?: string,
): Promise<void> {
  const other = await tx.category.findFirst({
    where: { nameKey, ...(categoryId && { id: { not: categoryId } }) },
    select: { id: true },
  });
  if (other) throw new CategoryNameTaken();
}

export function listCategories(db: PrismaClient, organizationId: string) {
  return inOrganization(
    db,
    organizationId,
    (tx) =>
      tx.category.findMany({
        select: SELECT,
        orderBy: [{ group: "asc" }, { nameKey: "asc" }],
      }),
    WAIT_LIMITS,
  );
}

interface CategoryChange {
  organizationId: string;
  /** Who changes it, taken from their authenticated session. */
  actorAccountId: string;
}

interface CategoryCreation extends CategoryChange {
  group: AssetGroupName;
  name: string;
}

/** The caller must authorize first; it is checked again once locked. */
export async function createCategory(
  db: PrismaClient,
  input: CategoryCreation,
) {
  const { organizationId, actorAccountId, group } = input;
  const name = validName(input.name);
  const nameKey = categoryNameKey(name);
  return inOrganization(
    db,
    organizationId,
    async (tx) => {
      await lockOrganization(tx, organizationId);
      await assertStillManagesInventory(tx, organizationId, actorAccountId);
      await assertNameFree(tx, nameKey);
      const category = await tx.category.create({
        data: { organizationId, group, name, nameKey },
        select: SELECT,
      });
      await recordAudit(tx, {
        organizationId,
        actorAccountId,
        action: "category.created",
        entityId: category.id,
        after: { name, group },
      });
      return category;
    },
    options,
  );
}

interface CategoryUpdate extends CategoryChange {
  categoryId: string;
  /** Left out to keep the current one. */
  group?: AssetGroupName;
  name?: string;
}

/**
 * Rename a category, move it to another group, or both. What it already has
 * changes nothing. The caller must authorize first; it is checked again once
 * locked.
 */
export async function updateCategory(db: PrismaClient, input: CategoryUpdate) {
  const { organizationId, actorAccountId, categoryId } = input;
  const renamed = input.name === undefined ? undefined : validName(input.name);
  return inOrganization(
    db,
    organizationId,
    async (tx) => {
      await lockOrganization(tx, organizationId);
      await assertStillManagesInventory(tx, organizationId, actorAccountId);
      const current = await tx.category.findFirst({
        where: { id: categoryId, organizationId },
        select: SELECT,
      });
      if (!current) throw new CategoryNotFound();
      const name = renamed ?? current.name;
      const group = input.group ?? current.group;
      if (name === current.name && group === current.group) return current;
      const nameKey = categoryNameKey(name);
      await assertNameFree(tx, nameKey, categoryId);
      const category = await tx.category.update({
        where: { id: categoryId },
        data: { group, name, nameKey },
        select: SELECT,
      });
      await recordAudit(tx, {
        organizationId,
        actorAccountId,
        action: "category.updated",
        entityId: categoryId,
        before: { name: current.name, group: current.group },
        after: { name, group },
      });
      return category;
    },
    options,
  );
}
