import { Prisma, type PrismaClient } from "../generated/prisma/client";

/**
 * The models an organization transaction reaches, with their compound unique
 * keys. Those not owned have no `organizationId`: they are not filtered, but
 * their relations are closed too.
 */
const MODELS = {
  Account: {
    fields: Prisma.AccountScalarFieldEnum,
    compound: [],
    owned: false,
  },
  Alert: {
    fields: Prisma.AlertScalarFieldEnum,
    compound: ["organizationId_id"],
    owned: true,
  },
  AlertEmail: {
    fields: Prisma.AlertEmailScalarFieldEnum,
    compound: ["organizationId_id", "organizationId_userId_day"],
    owned: true,
  },
  AlertRun: {
    fields: Prisma.AlertRunScalarFieldEnum,
    compound: ["organizationId_day"],
    owned: true,
  },
  Assignment: {
    fields: Prisma.AssignmentScalarFieldEnum,
    compound: ["organizationId_openedById", "organizationId_closedById"],
    owned: true,
  },
  Asset: {
    fields: Prisma.AssetScalarFieldEnum,
    compound: ["organizationId_id"],
    owned: true,
  },
  AssetPhoto: {
    fields: Prisma.AssetPhotoScalarFieldEnum,
    compound: ["organizationId_assetId_slot"],
    owned: true,
  },
  AuditEvent: {
    fields: Prisma.AuditEventScalarFieldEnum,
    compound: [],
    owned: true,
  },
  Category: {
    fields: Prisma.CategoryScalarFieldEnum,
    compound: ["organizationId_id", "organizationId_nameKey"],
    owned: true,
  },
  Invitation: {
    fields: Prisma.InvitationScalarFieldEnum,
    compound: [],
    owned: true,
  },
  InvitationOutbox: {
    fields: Prisma.InvitationOutboxScalarFieldEnum,
    compound: [],
    owned: false,
  },
  Checklist: {
    fields: Prisma.ChecklistScalarFieldEnum,
    compound: ["organizationId_categoryId", "organizationId_id"],
    owned: true,
  },
  Discrepancy: {
    fields: Prisma.DiscrepancyScalarFieldEnum,
    compound: ["organizationId_id", "organizationId_operationId"],
    owned: true,
  },
  Inspection: {
    fields: Prisma.InspectionScalarFieldEnum,
    compound: ["organizationId_id", "organizationId_operationId"],
    owned: true,
  },
  MaintenancePlan: {
    fields: Prisma.MaintenancePlanScalarFieldEnum,
    compound: ["organizationId_id"],
    owned: true,
  },
  Movement: {
    fields: Prisma.MovementScalarFieldEnum,
    compound: ["organizationId_id", "organizationId_operationId"],
    owned: true,
  },
  Person: {
    fields: Prisma.PersonScalarFieldEnum,
    compound: [
      "organizationId_id",
      "organizationId_rut",
      "organizationId_userId",
    ],
    owned: true,
  },
  Place: {
    fields: Prisma.PlaceScalarFieldEnum,
    compound: ["organizationId_id", "organizationId_parentId_nameKey"],
    owned: true,
  },
  User: {
    fields: Prisma.UserScalarFieldEnum,
    compound: ["organizationId_accountId", "organizationId_id"],
    owned: true,
  },
  WorkOrder: {
    fields: Prisma.WorkOrderScalarFieldEnum,
    compound: ["organizationId_id"],
    owned: true,
  },
} as const;

const FILTERED = [
  "aggregate",
  "count",
  "deleteMany",
  "findFirst",
  "findFirstOrThrow",
  "findMany",
  "groupBy",
  "updateMany",
  "updateManyAndReturn",
] as const;
const UNIQUE = [
  "delete",
  "findUnique",
  "findUniqueOrThrow",
  "update",
  "upsert",
] as const;
const CREATES = ["create", "createMany", "createManyAndReturn"] as const;
const OPERATIONS = [...FILTERED, ...UNIQUE, ...CREATES];
type Operation = (typeof OPERATIONS)[number];

const AGGREGATES = ["_count", "_sum", "_avg", "_min", "_max"];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export class OrganizationScopeError extends Error {
  constructor(reason: string) {
    super(`Not allowed in an organization scope: ${reason}`);
  }
}

function reject(reason: string): never {
  throw new OrganizationScopeError(reason);
}

function record(value: unknown, what: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value))
    reject(`invalid ${what}`);
  return value as Record<string, unknown>;
}

const list = (value: unknown): unknown[] =>
  Array.isArray(value) ? value : [value];

function entries(value: unknown, what: string): [string, unknown][] {
  return Object.entries(record(value, what)).filter(
    ([, entry]) => entry !== undefined,
  );
}

/**
 * Check every argument against an allow list of the model's own columns, so a
 * relation, present or future, cannot be reached, and add the organization.
 */
function scopeArguments(
  modelName: string,
  operation: string,
  args: unknown,
  organizationId: string,
): Record<string, unknown> {
  if (!Object.hasOwn(MODELS, modelName)) reject(`model ${modelName}`);
  const model = MODELS[modelName as keyof typeof MODELS];
  const compound: readonly string[] = model.compound;
  const isField = (name: string) => Object.hasOwn(model.fields, name);
  const isIn = (group: readonly string[]) => group.includes(operation);
  if (!isIn(OPERATIONS)) reject(`operation ${operation}`);

  function names(value: unknown, what: string, alsoAll = false): void {
    for (const [name] of entries(value, what))
      if (!isField(name) && !(alsoAll && name === "_all"))
        reject(`${what} field ${name}`);
  }
  function filter(value: unknown, what: string): void {
    for (const [name, entry] of entries(value, what)) {
      if (name === "AND" || name === "OR" || name === "NOT")
        list(entry).forEach((item) => filter(item, what));
      else if (compound.includes(name)) names(entry, what);
      else if (!isField(name)) reject(`${what} field ${name}`);
    }
  }
  function selection(value: unknown, what: string): void {
    names(value, what, operation === "count");
    for (const [name, entry] of entries(value, what))
      if (typeof entry !== "boolean") reject(`${what} field ${name}`);
  }
  function ordering(value: unknown): void {
    for (const item of list(value))
      for (const [name, entry] of entries(item, "orderBy")) {
        if (AGGREGATES.includes(name)) names(entry, "orderBy", true);
        else if (!isField(name)) reject(`orderBy field ${name}`);
      }
  }
  function columns(value: unknown, what: string): void {
    for (const name of list(value))
      if (typeof name !== "string" || !isField(name)) reject(`${what} field`);
  }
  /** An update may not move a row to another organization. */
  function unmoved(value: unknown): void {
    names(value, "data");
    const target = record(value, "data").organizationId;
    if (target !== undefined && target !== organizationId)
      reject("another organization");
  }
  function owned(value: unknown): Record<string, unknown> {
    unmoved(value);
    return { ...record(value, "data"), organizationId };
  }

  const input = record(args ?? {}, "arguments");
  for (const [name, value] of entries(input, "arguments")) {
    if (name === "where" || name === "having") filter(value, name);
    else if (name === "cursor") filter(value, name);
    else if (name === "select" || name === "omit") selection(value, name);
    else if (name === "orderBy") ordering(value);
    else if (name === "distinct" || name === "by") columns(value, name);
    else if (AGGREGATES.includes(name)) {
      if (typeof value !== "boolean") names(value, name, true);
    } else if (name === "data") {
      if (!isIn(CREATES)) unmoved(value);
    } else if (name === "update") unmoved(value);
    else if (
      !["create", "take", "skip", "skipDuplicates", "limit"].includes(name)
    )
      reject(`argument ${name}`);
  }

  if (!model.owned) {
    // No column to filter by: only the shape is limited.
    if (isIn(CREATES)) list(input.data).forEach((item) => names(item, "data"));
    if (operation === "upsert") names(input.create, "data");
    return input;
  }

  const own = { organizationId };
  if (isIn(FILTERED))
    return {
      ...input,
      where: input.where ? { AND: [input.where, own] } : own,
      // Prisma looks the cursor row up without `where`, so limit it as well.
      ...(input.cursor === undefined
        ? {}
        : { cursor: { ...record(input.cursor, "cursor"), ...own } }),
    };
  if (isIn(UNIQUE)) {
    // Prisma needs the unique key at the top level of the filter.
    const where = record(input.where, "where");
    const and = where.AND === undefined ? [] : list(where.AND);
    return {
      ...input,
      where: { ...where, AND: [...and, own] },
      ...(operation === "upsert" ? { create: owned(input.create) } : {}),
    };
  }
  if (isIn(CREATES))
    return {
      ...input,
      data: Array.isArray(input.data)
        ? input.data.map(owned)
        : owned(input.data),
    };
  return reject(`operation ${operation}`);
}

/** Only the operations: a Prisma delegate also exposes the whole client. */
function operationsOf(
  delegate: Record<Operation, unknown>,
  operations: readonly Operation[],
) {
  return Object.freeze(
    Object.fromEntries(
      operations.map((operation) => [
        operation,
        (delegate[operation] as (...args: unknown[]) => unknown).bind(delegate),
      ]),
    ),
  );
}

export function canonicalOrganizationId(value: unknown): string | null {
  return typeof value === "string" && UUID.test(value)
    ? value.toLowerCase()
    : null;
}

/** Inventory rows and people are listed, found, added and changed, never removed. */
const KEPT = ["create", "findFirst", "findMany", "update"] as const;

/** What each delegate offers inside an organization. */
const DELEGATES = {
  // No organization column to filter by: only what the application needs.
  account: [
    "createManyAndReturn",
    "findMany",
    "findUnique",
    "findUniqueOrThrow",
  ],
  invitationOutbox: ["create", "update", "updateMany"],
  // The daily job only adds: an alert is never changed nor removed.
  alert: ["createMany", "findMany"],
  // Queued by the job, then marked by the sender.
  alertEmail: ["createMany", "updateMany"],
  alertRun: ["createMany", "findFirst"],
  asset: KEPT,
  // An assignment is added and closed, and never removed.
  assignment: KEPT,
  // A photo is removed for good, one at a time.
  assetPhoto: ["create", "delete", "findFirst", "findMany", "update"],
  auditEvent: OPERATIONS,
  category: KEPT,
  // A checklist is replaced and never removed; the inspections only grow, as
  // the log of movements does: the database refuses anything else.
  checklist: KEPT,
  inspection: ["create", "findFirst", "findMany"],
  // What was refused is added and marked as reviewed, never removed.
  discrepancy: KEPT,
  invitation: OPERATIONS,
  // Plans and orders are added and changed, never removed.
  maintenancePlan: KEPT,
  // The log of movements only grows: the database refuses anything else.
  movement: ["create", "findFirst", "findMany"],
  person: KEPT,
  place: KEPT,
  user: OPERATIONS,
  workOrder: KEPT,
} as const satisfies Record<string, readonly Operation[]>;

type Delegates = {
  [Name in keyof typeof DELEGATES]: Pick<
    Prisma.TransactionClient[Name],
    (typeof DELEGATES)[Name][number]
  >;
};

/** What organization work may use; a plain transaction offers it too. */
export type OrganizationTransaction = Delegates &
  Pick<Prisma.TransactionClient, "$queryRaw">;

interface TransactionOptions {
  isolationLevel?: Prisma.TransactionIsolationLevel;
  maxWait?: number;
  timeout?: number;
}

/**
 * For statements that used to run on their own: they keep waiting for a
 * connection or a lock instead of failing after Prisma's 2 s to start and 5 s
 * to finish.
 */
export const WAIT_LIMITS = { maxWait: 60_000, timeout: 60_000 };

/**
 * Declare the organization of an open transaction. Row-level security reads it;
 * it ends with the transaction. The database refuses a user those policies would
 * not restrict.
 */
export async function enterOrganization(
  tx: Pick<Prisma.TransactionClient, "$executeRaw">,
  organizationId: string,
): Promise<void> {
  await tx.$executeRaw`SELECT enter_organization(${organizationId}::uuid)`;
}

/**
 * Run work in one transaction that names the organization, which the caller must
 * already have verified. Row-level security limits every query to it, and this
 * extension also limits what Prisma reads and writes there.
 */
export async function inOrganization<Result>(
  db: PrismaClient,
  organizationId: string | undefined,
  work: (tx: OrganizationTransaction) => Promise<Result>,
  options?: TransactionOptions,
): Promise<Result> {
  const id = canonicalOrganizationId(organizationId);
  if (!id) reject("invalid organization identifier");
  const scoped = db.$extends({
    query: {
      $allModels: {
        async $allOperations({ model, operation, args, query }) {
          return query(
            scopeArguments(model, operation, args, id) as typeof args,
          );
        },
      },
    },
  });
  return scoped.$transaction(async (tx) => {
    await enterOrganization(tx, id);
    const delegates = Object.fromEntries(
      Object.entries(DELEGATES).map(([name, operations]) => [
        name,
        operationsOf(tx[name as keyof Delegates], operations),
      ]),
    ) as unknown as Delegates;
    return work(
      Object.freeze({
        ...delegates,
        $queryRaw: tx.$queryRaw.bind(tx),
      }) as OrganizationTransaction,
    );
  }, options);
}
