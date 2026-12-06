// What a maintenance plan is made of: a name, what it covers, how often it
// repeats and the day it is first due. Pure, like the rest of the domain.
import { displayName } from "../../../common/display-name";
import { calendarDay } from "./dates";

/** A plan repeats at most every hundred years, in months or in days. */
export const MAX_INTERVAL_MONTHS = 1200;
export const MAX_INTERVAL_DAYS = 36500;

/** What the application knows to read a request: its identifiers. */
export interface Reading {
  /** The identifier as stored, or null when the value cannot be one. */
  id: (value: unknown) => string | null;
}

/** A plan as it starts: active, and covering one thing only. */
export interface NewPlan {
  name: string;
  /** Every asset of the category, those it has and those it will have. */
  categoryId: string | null;
  /** One asset. Exactly one of the two. */
  assetId: string | null;
  /** Exactly one of the two intervals. */
  intervalMonths: number | null;
  intervalDays: number | null;
  /** `YYYY-MM-DD`: when it is due for an asset that never had it done. */
  firstDate: string;
}

/** What a plan may change into. It never covers anything else. */
export interface PlanChanges {
  name?: string;
  intervalMonths?: number | null;
  intervalDays?: number | null;
  firstDate?: string;
  active?: boolean;
}

/** A value left out or null: the field is not there. */
const absent = (value: unknown) => value === undefined || value === null;

const whole = (max: number) => (value: unknown) =>
  typeof value === "number" &&
  Number.isInteger(value) &&
  value >= 1 &&
  value <= max
    ? value
    : null;

const months = whole(MAX_INTERVAL_MONTHS);
const days = whole(MAX_INTERVAL_DAYS);

/**
 * The interval sent, as stored, or undefined when it is none or both, or one is
 * not what it must be. Exactly one of the two is a number.
 */
function interval(
  sent: Readonly<Record<string, unknown>>,
): Pick<NewPlan, "intervalMonths" | "intervalDays"> | undefined {
  const inMonths = absent(sent.intervalMonths);
  const inDays = absent(sent.intervalDays);
  if (inMonths === inDays) return undefined;
  if (!inMonths) {
    const value = months(sent.intervalMonths);
    return value === null
      ? undefined
      : { intervalMonths: value, intervalDays: null };
  }
  const value = days(sent.intervalDays);
  return value === null
    ? undefined
    : { intervalMonths: null, intervalDays: value };
}

const nameOf = (value: unknown) =>
  typeof value === "string" ? displayName(value) : null;

const dayOf = (value: unknown) =>
  typeof value === "string" ? calendarDay(value) : null;

/**
 * The plan sent, as stored, or null when something is missing or cannot be it.
 * Anything else that was sent is ignored.
 */
export function readNewPlan(
  sent: Readonly<Record<string, unknown>>,
  { id }: Reading,
): NewPlan | null {
  const name = nameOf(sent.name);
  const firstDate = dayOf(sent.firstDate);
  const every = interval(sent);
  const onCategory = !absent(sent.categoryId);
  const onAsset = !absent(sent.assetId);
  if (!name || !firstDate || !every || onCategory === onAsset) return null;
  const categoryId = onCategory ? id(sent.categoryId) : null;
  const assetId = onAsset ? id(sent.assetId) : null;
  if (onCategory ? categoryId === null : assetId === null) return null;
  return { name, categoryId, assetId, ...every, firstDate };
}

/**
 * The fields sent that change, as stored, or null when one cannot be, or none
 * is sent, or the plan is asked to cover something else. Sending one interval
 * makes it the plan's interval: the other is emptied.
 */
export function readPlanChanges(
  sent: Readonly<Record<string, unknown>>,
): PlanChanges | null {
  if (Object.hasOwn(sent, "categoryId") || Object.hasOwn(sent, "assetId"))
    return null;
  const changes: PlanChanges = {};
  if (sent.name !== undefined) {
    const name = nameOf(sent.name);
    if (!name) return null;
    changes.name = name;
  }
  if (sent.firstDate !== undefined) {
    const firstDate = dayOf(sent.firstDate);
    if (!firstDate) return null;
    changes.firstDate = firstDate;
  }
  if (sent.active !== undefined) {
    if (typeof sent.active !== "boolean") return null;
    changes.active = sent.active;
  }
  if (sent.intervalMonths !== undefined || sent.intervalDays !== undefined) {
    const every = interval(sent);
    if (!every) return null;
    Object.assign(changes, every);
  }
  return Object.keys(changes).length === 0 ? null : changes;
}
