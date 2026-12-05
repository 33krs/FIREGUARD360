// What a sheet asks for, checked against what the organization has. Nothing is
// read or written here. The rules of an asset are inventario's and those of an
// assignment movimientos': this only says which column breaks which.
import {
  amountsAgree,
  assetCodeKey,
  assetValues,
  canHold,
  isCartGroup,
  isContainable,
  type NewAsset,
} from "../../inventario";
import { assignmentRefusal } from "../../movimientos";
import {
  FIELD_COLUMNS,
  orderErrors,
  type AssetField,
  type ReadRow,
  type RowError,
  type RowReason,
} from "../dominio/row";
import type { Column } from "../dominio/sheet";

/** What the rows of a sheet may name. */
export interface Existing {
  categories: readonly { id: string; nameKey: string; group: string }[];
  places: readonly { id: string; parentId: string | null; nameKey: string }[];
  /** The live assets that hold one of the codes the rows name. */
  assets: readonly {
    id: string;
    codeKey: string;
    categoryId: string;
    state: string;
    containerId: string | null;
  }[];
  people: readonly { id: string; rut: string; active: boolean }[];
}

export interface ImportSummary {
  assets: number;
  assignments: number;
  inCarts: number;
}

export interface CheckedSheet {
  /** Counts the rows with nothing wrong. */
  summary: ImportSummary;
  errors: RowError[];
  /** What to create, in the order of the rows; to be used only without errors. */
  assets: NewAsset[];
  /** Who gets which of them, by its position. */
  assignments: { at: number; personId: string }[];
}

/** The codes and the RUT the rows name, to look them up. */
export function namedBy(rows: readonly ReadRow[]) {
  return {
    // Only what can be a code: anything else is the code of no asset, and the
    // database refuses some of it.
    codes: rows
      .flatMap(({ fields, cart }) => [fields.code, cart])
      .flatMap((code) => assetValues({ code })?.code ?? []),
    ruts: rows.flatMap(({ rut }) => rut ?? []),
  };
}

/** The key of a code that can be one, or null. */
function keyOf(code: unknown): string | null {
  const stored = assetValues({ code })?.code;
  return stored === undefined ? null : assetCodeKey(stored);
}

export function checkRows(
  rows: readonly ReadRow[],
  has: Existing,
): CheckedSheet {
  const categories = new Map(has.categories.map((one) => [one.nameKey, one]));
  const groups = new Map(has.categories.map(({ id, group }) => [id, group]));
  const places = new Map(
    has.places.map((one) => [`${one.parentId}/${one.nameKey}`, one.id]),
  );
  const existing = new Map(has.assets.map((one) => [one.codeKey, one]));
  const people = new Map(has.people.map((one) => [one.rut, one]));

  /** The place at the end of a path of names from a root. */
  const placeAt = (path: readonly string[]) =>
    path.reduce<string | null | undefined>(
      (parent, name) =>
        parent === undefined ? undefined : places.get(`${parent}/${name}`),
      null,
    ) ?? undefined;
  const categoryOf = (row: ReadRow) =>
    row.category === null ? undefined : categories.get(row.category);

  // The first row of each code is the one that code names within the file.
  const keys = rows.map(({ fields }) => keyOf(fields.code));
  const listed = new Map<string, number>();
  keys.forEach((key, at) => {
    if (key !== null && !listed.has(key)) listed.set(key, at);
  });

  const errors: RowError[] = [];
  const assets: NewAsset[] = [];
  const assignments: CheckedSheet["assignments"] = [];
  const summary: ImportSummary = { assets: 0, assignments: 0, inCarts: 0 };

  rows.forEach((row, at) => {
    const found = [...row.errors];
    const refuse = (column: Column, reason: RowReason) =>
      found.push({ row: row.row, column, reason });
    const refused = (column: Column) =>
      found.some((error) => error.column === column);

    for (const [field, value] of Object.entries(row.fields)) {
      const column = FIELD_COLUMNS[field as AssetField];
      if (!refused(column) && !assetValues({ [field]: value }))
        refuse(column, "invalid");
    }
    const { cost = null, residualValue = 0 } = row.fields;
    if (
      !refused("costo_clp") &&
      !refused("valor_residual_clp") &&
      !amountsAgree(cost as number | null, residualValue as number)
    )
      refuse("valor_residual_clp", "invalid");

    const category = categoryOf(row);
    if (row.category !== null && !category)
      refuse("categoria", "unknown_category");

    const placeId = row.place ? placeAt(row.place) : undefined;
    if (row.place && !placeId) refuse("ubicacion", "unknown_place");

    const key = keys[at];
    if (key !== null) {
      if (existing.has(key)) refuse("codigo", "code_taken");
      if (listed.get(key) !== at) refuse("codigo", "code_repeated");
    }

    let containerId: string | undefined;
    let cartAt: number | undefined;
    if (row.cart !== null) {
      const cartKey = keyOf(row.cart);
      if (cartKey === null) refuse("contenedor_codigo", "invalid");
      else {
        if (category && !isContainable(category.group))
          refuse("contenedor_codigo", "cannot_be_inside");
        const cart = existing.get(cartKey);
        const inFile = listed.get(cartKey);
        if (cart) {
          containerId = cart.id;
          const group = groups.get(cart.categoryId);
          if (!canHold({ ...cart, group }))
            refuse("contenedor_codigo", "not_a_cart");
        } else if (inFile === undefined) {
          refuse("contenedor_codigo", "unknown_cart");
        } else {
          cartAt = inFile;
          const other = rows[inFile];
          const group = categoryOf(other)?.group;
          const state = String(other.fields.state);
          // A row without a category of its own already says so.
          if (
            group !== undefined &&
            (other.inCart || !canHold({ group, state, containerId: null }))
          )
            refuse("contenedor_codigo", "not_a_cart");
        }
      }
    }

    let personId: string | undefined;
    if (row.assigned) {
      const person = row.rut === null ? undefined : people.get(row.rut);
      if (row.rut !== null && !person)
        refuse("asignado_a_rut", "unknown_person");
      else if (person && !person.active)
        refuse("asignado_a_rut", "inactive_person");
      personId = person?.id;
      // Whether the asset is one to assign, whoever would receive it. A state
      // that cannot be read is told in its own column.
      const { state } = row.fields;
      const refusal = assignmentRefusal(
        {
          state:
            state === "EN_MANTENCION" || state === "DE_BAJA"
              ? state
              : "OPERATIVO",
          isCart: isCartGroup(category?.group),
          assigned: false,
          placeId: placeId ?? null,
          containerId: containerId ?? null,
        },
        { active: true },
      );
      if (refusal !== null) refuse("asignado_a_rut", "cannot_be_assigned");
    }

    errors.push(...found);
    if (found.length === 0) {
      summary.assets += 1;
      if (row.assigned) summary.assignments += 1;
      if (row.inCart) summary.inCarts += 1;
    }
    assets.push({
      fields: {
        ...row.fields,
        categoryId: category?.id,
        ...(placeId && { placeId }),
        ...(containerId && { containerId }),
      },
      ...(cartAt !== undefined && { cartAt }),
    });
    if (personId) assignments.push({ at, personId });
  });

  return { summary, errors: orderErrors(errors), assets, assignments };
}
