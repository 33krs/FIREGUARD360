// A maintenance plan: what it covers, how often it repeats and the day it is
// first due. What the API answers is checked before it is used, and what the
// form sends is decided here, apart from the screens.
import { hasStrings, isRecord, listIn } from "../api/answers.ts";
import { isCalendarDay } from "../inventory/assets/asset-decommission.ts";
import {
  changesOf,
  nameProblem,
  problems,
  type FormReading,
  type Typed,
} from "../inventory/form.ts";

/** A plan as the API answers it. It covers a category or one asset, never both. */
export interface Plan {
  id: string;
  name: string;
  categoryId: string | null;
  assetId: string | null;
  /** Exactly one of the two intervals is a number. */
  intervalMonths: number | null;
  intervalDays: number | null;
  /** A calendar day, `YYYY-MM-DD`: when it is due for an asset never done. */
  firstDate: string;
  /** An archived plan stops falling due and takes no orders. */
  active: boolean;
  createdAt: string;
}

const textOrNothing = (value: unknown) =>
  value === null || typeof value === "string";
const numberOrNothing = (value: unknown) =>
  value === null || typeof value === "number";

export const isPlan = (value: unknown): value is Plan =>
  isRecord(value) &&
  hasStrings(value, "id", "name", "firstDate", "createdAt") &&
  textOrNothing(value.categoryId) &&
  textOrNothing(value.assetId) &&
  // Exactly one of the two, as the API stores it.
  (value.categoryId === null) !== (value.assetId === null) &&
  numberOrNothing(value.intervalMonths) &&
  numberOrNothing(value.intervalDays) &&
  (value.intervalMonths === null) !== (value.intervalDays === null) &&
  typeof value.active === "boolean";

export const readPlans = (body: unknown) => listIn(body, "plans", isPlan);

export const readPlan = (body: unknown) =>
  isRecord(body) && isPlan(body.plan) ? body.plan : undefined;

/** How often a plan repeats. */
export function intervalText({ intervalMonths, intervalDays }: Plan): string {
  if (intervalMonths !== null)
    return `Cada ${intervalMonths} ${intervalMonths === 1 ? "mes" : "meses"}`;
  const days = intervalDays ?? 0;
  return `Cada ${days} ${days === 1 ? "día" : "días"}`;
}

/** The most a plan may repeat, as in the API: about a hundred years. */
const MAX_EVERY = { months: 1200, days: 36500 } as const;
type Unit = keyof typeof MAX_EVERY;

const isUnit = (unit: string): unit is Unit => Object.hasOwn(MAX_EVERY, unit);

const WRONG_DAY = "Escriba una fecha completa.";

function dayProblem(day: string, partial: boolean): string | undefined {
  if (partial) return WRONG_DAY;
  if (!day) return "Escriba la fecha en que vence por primera vez.";
  return isCalendarDay(day) ? undefined : WRONG_DAY;
}

/**
 * Read and check the form of a plan. `incomplete` names the fields typed only
 * in part, which would otherwise read as empty. A new plan covers a category,
 * or the asset it is made for; one being edited never covers anything else, so
 * that is not read.
 */
export function readPlanForm(
  typed: Typed,
  incomplete: ReadonlySet<string>,
  before?: Plan,
  assetId?: string,
): FormReading {
  const name = typed("name").trim();
  const categoryId = typed("categoryId").trim();
  const unit = typed("unit") || "months";
  const every = typed("every").trim();
  const firstDate = typed("firstDate");
  const placing = before === undefined;
  const unitKnown = isUnit(unit);
  const amount = /^\d+$/.test(every) ? Number(every) : NaN;
  const max = unitKnown ? MAX_EVERY[unit] : 0;

  const errors = problems({
    name: nameProblem(name, "Escriba el nombre."),
    categoryId:
      !placing || assetId || categoryId ? undefined : "Elija una categoría.",
    unit: unitKnown ? undefined : "Elija si se repite en meses o en días.",
    every:
      !unitKnown || (amount >= 1 && amount <= max)
        ? undefined
        : `Escriba un número entero de 1 a ${max}.`,
    firstDate: dayProblem(firstDate, incomplete.has("firstDate")),
  });
  const body = changesOf(before, {
    name,
    ...(placing && (assetId ? { assetId } : { categoryId })),
    // The API takes the one sent and empties the other.
    [unit === "days" ? "intervalDays" : "intervalMonths"]: amount,
    firstDate,
    // Left unchecked, the browser sends nothing: that archives the plan.
    ...(!placing && { active: typed("active") === "yes" }),
  });
  return { errors, body };
}
