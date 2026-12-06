// How the application says no, each in a class of its own so that the routes
// can answer each as it deserves.

/** The request cannot be read: see `readNewPlan`, `readOrder` and the rest. */
export class InvalidMaintenance extends Error {}

/** The organization has no such plan. */
export class PlanNotFound extends Error {}

/** The organization has no such order. */
export class OrderNotFound extends Error {}

/** The asset is not one of the organization, or it was deleted. */
export class MaintenanceAssetNotFound extends Error {}

/** The category is not one of the organization. */
export class MaintenanceCategoryNotFound extends Error {}

/** What a rule of maintenance refuses, by the reason the answer gives. */
export const REFUSALS = {
  ASSET_DECOMMISSIONED: {
    reason: "asset_decommissioned",
    message: "A decommissioned asset has no maintenance",
  },
  PLAN_ARCHIVED: {
    reason: "plan_archived",
    message: "An archived plan takes no orders",
  },
  NOT_COVERED: {
    reason: "asset_not_covered",
    message: "The plan does not cover the asset",
  },
  ORDER_CLOSED: {
    reason: "order_closed",
    message: "The order is already closed",
  },
} as const;

export type RefusalReason = (typeof REFUSALS)[keyof typeof REFUSALS]["reason"];

/** A rule of maintenance refuses it; `reason` says which. */
export class MaintenanceRefused extends Error {
  readonly reason: RefusalReason;

  constructor(refusal: (typeof REFUSALS)[keyof typeof REFUSALS]) {
    super(refusal.message);
    this.reason = refusal.reason;
  }
}
