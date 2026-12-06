// When each covered asset is due for each plan: the day of the last maintenance
// done plus the interval, or the plan's first day if none was. Pure, so what is
// due depends only on what is given, with today's day passed in.
import { addDays, addMonths } from "./dates";

/** What a plan says of when it is due, and what it covers. */
export interface DuePlan {
  id: string;
  name: string;
  categoryId: string | null;
  assetId: string | null;
  intervalMonths: number | null;
  intervalDays: number | null;
  /** `YYYY-MM-DD`. */
  firstDate: string;
}

/** An asset a plan may cover: not deleted and not decommissioned. */
export interface DueAsset {
  id: string;
  code: string;
  name: string;
  categoryId: string;
}

/** A preventive order that was carried out, on a day. */
export interface DoneOrder {
  planId: string;
  assetId: string;
  /** `YYYY-MM-DD`. */
  doneOn: string;
}

/** What a plan owes for one asset. */
export interface DueItem {
  planId: string;
  planName: string;
  assetId: string;
  assetCode: string;
  assetName: string;
  /** `YYYY-MM-DD`. */
  dueOn: string;
  /** The day it was last done for this asset, if it ever was. */
  lastDoneOn: string | null;
  /** The day has passed: today is not late. */
  overdue: boolean;
}

/** Whether the plan covers the asset: its category, or the asset it names. */
export function covers(
  plan: Pick<DuePlan, "categoryId" | "assetId">,
  asset: Pick<DueAsset, "id" | "categoryId">,
): boolean {
  return plan.assetId === null
    ? plan.categoryId === asset.categoryId
    : plan.assetId === asset.id;
}

/**
 * The day it is due: the first date of the plan if it was never done, and
 * otherwise the last day it was done plus the interval, counted from that day.
 */
export function nextDue(
  plan: Pick<DuePlan, "firstDate" | "intervalMonths" | "intervalDays">,
  lastDoneOn: string | null,
): string {
  if (lastDoneOn === null) return plan.firstDate;
  return plan.intervalMonths === null
    ? addDays(lastDoneOn, plan.intervalDays ?? 0)
    : addMonths(lastDoneOn, plan.intervalMonths);
}

const earlier = (first: string, second: string) =>
  first < second ? -1 : first > second ? 1 : 0;

/**
 * Every plan given, for every asset given that it covers, from the earliest day
 * to the latest; the same day goes by asset code. Pass only the plans that are
 * active and the assets that can be maintained.
 */
export function dueItems(
  plans: readonly DuePlan[],
  assets: readonly DueAsset[],
  done: readonly DoneOrder[],
  today: string,
): DueItem[] {
  // The last day each plan was done for each asset.
  const last = new Map<string, string>();
  for (const { planId, assetId, doneOn } of done) {
    const key = `${planId}\n${assetId}`;
    const known = last.get(key);
    if (known === undefined || doneOn > known) last.set(key, doneOn);
  }
  const items: DueItem[] = [];
  for (const plan of plans)
    for (const asset of assets) {
      if (!covers(plan, asset)) continue;
      const lastDoneOn = last.get(`${plan.id}\n${asset.id}`) ?? null;
      const dueOn = nextDue(plan, lastDoneOn);
      items.push({
        planId: plan.id,
        planName: plan.name,
        assetId: asset.id,
        assetCode: asset.code,
        assetName: asset.name,
        dueOn,
        lastDoneOn,
        overdue: dueOn < today,
      });
    }
  return items.sort(
    (a, b) =>
      earlier(a.dueOn, b.dueOn) ||
      earlier(a.assetCode, b.assetCode) ||
      earlier(a.planName, b.planName) ||
      earlier(a.planId, b.planId) ||
      earlier(a.assetId, b.assetId),
  );
}
