import { Prisma, type PrismaClient } from "./generated/prisma/client";

/** Models that carry `organizationId`, with their compound unique keys. */
const MODELS = {
  Asset: {
    fields: Prisma.AssetScalarFieldEnum,
    compound: ["organizationId_code"],
  },
  Invitation: { fields: Prisma.InvitationScalarFieldEnum, compound: [] },
  User: {
    fields: Prisma.UserScalarFieldEnum,
    compound: ["organizationId_accountId"],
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
function operationsOf<Delegate extends Record<Operation, unknown>>(
  delegate: Delegate,
): Pick<Delegate, Operation> {
  return Object.freeze(
    Object.fromEntries(
      OPERATIONS.map((operation) => [
        operation,
        (delegate[operation] as (...args: unknown[]) => unknown).bind(delegate),
      ]),
    ),
  ) as Pick<Delegate, Operation>;
}

export function canonicalOrganizationId(value: unknown): string | null {
  return typeof value === "string" && UUID.test(value)
    ? value.toLowerCase()
    : null;
}

/**
 * Data access limited to one organization, which must already be verified.
 * It guards against badly written queries; it is not a database boundary.
 */
export function forOrganization(
  db: PrismaClient,
  organizationId: string | undefined,
) {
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
  return Object.freeze({
    asset: operationsOf(scoped.asset),
    invitation: operationsOf(scoped.invitation),
    user: operationsOf(scoped.user),
  });
}
