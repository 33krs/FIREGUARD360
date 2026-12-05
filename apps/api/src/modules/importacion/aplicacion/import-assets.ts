// The two things done with the rows of a sheet: reviewing them, which writes
// nothing, and importing them, all or nothing.
import { randomUUID } from "node:crypto";
import {
  inOrganization,
  WAIT_LIMITS,
  type OrganizationTransaction,
} from "../../../common/organization-scope";
import type { PrismaClient } from "../../../generated/prisma/client";
import {
  createAssets,
  findAssetsByCode,
  onceMoreIfTaken,
  readCategoryKeys,
} from "../../inventario";
import { recordAssignment } from "../../movimientos";
import {
  assertStillManagesInventory,
  findPeopleByRut,
  lockOrganization,
  readPlaceTree,
} from "../../organizaciones";
import { readRow, type RowError } from "../dominio/row";
import type { SheetRow } from "../dominio/sheet";
import { checkRows, namedBy, type CheckedSheet } from "./check-rows";

/** Some row cannot be imported, so none was. */
export class ImportRefused extends Error {
  constructor(readonly errors: RowError[]) {
    super("The file has rows that cannot be imported");
  }
}

const options = { isolationLevel: "ReadCommitted" as const, ...WAIT_LIMITS };

/** The rows against what the organization has at this moment. */
async function check(
  tx: OrganizationTransaction,
  organizationId: string,
  sheet: readonly SheetRow[],
): Promise<CheckedSheet> {
  const rows = sheet.map(readRow);
  const { codes, ruts } = namedBy(rows);
  return checkRows(rows, {
    categories: await readCategoryKeys(tx),
    places: await readPlaceTree(tx),
    assets: await findAssetsByCode(tx, organizationId, codes),
    people: await findPeopleByRut(tx, organizationId, ruts),
  });
}

/** What an import of the rows would do. The caller must authorize first. */
export function reviewImport(
  db: PrismaClient,
  input: { organizationId: string; rows: readonly SheetRow[] },
) {
  const { organizationId, rows } = input;
  return inOrganization(
    db,
    organizationId,
    async (tx) => {
      const { summary, errors } = await check(tx, organizationId, rows);
      return { summary, errors };
    },
    options,
  );
}

/**
 * Create the assets of the rows and record their assignments, in one
 * transaction. What may have changed since a review is caught by checking the
 * rows again once the organization is locked. The caller must authorize first;
 * it is checked again under the lock.
 */
export function importAssets(
  db: PrismaClient,
  input: {
    organizationId: string;
    actorAccountId: string;
    rows: readonly SheetRow[];
  },
) {
  const { organizationId, actorAccountId, rows } = input;
  const author = { organizationId, actorAccountId };
  // A new QR token already taken fails the transaction, which runs once more.
  return onceMoreIfTaken(() =>
    inOrganization(
      db,
      organizationId,
      async (tx) => {
        await lockOrganization(tx, organizationId);
        await assertStillManagesInventory(tx, organizationId, actorAccountId);
        const checked = await check(tx, organizationId, rows);
        if (checked.errors.length > 0) throw new ImportRefused(checked.errors);
        const ids = await createAssets(tx, author, checked.assets);
        for (const { at, personId } of checked.assignments)
          await recordAssignment(tx, {
            ...author,
            assetId: ids[at],
            personId,
            operationId: randomUUID(),
          });
        return checked.summary;
      },
      options,
    ),
  );
}
