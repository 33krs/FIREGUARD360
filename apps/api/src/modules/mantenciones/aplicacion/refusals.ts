// How the application says no, each in a class of its own so that the routes
// can answer each as it deserves.

/** The request cannot be read: see `readNewPlan`, `readOrder` and the rest. */
export class InvalidMaintenance extends Error {}

/** The organization has no such plan. */
export class PlanNotFound extends Error {}

/** The organization has no such inspection. */
export class InspectionNotFound extends Error {}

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
  NO_CHECKLIST: {
    reason: "no_checklist",
    message: "The category of the asset has no checklist",
  },
  CHECKLIST_CHANGED: {
    reason: "checklist_changed",
    message: "The checklist changed since it was read",
  },
  OPERATION_REUSED: {
    reason: "operation_reused",
    message: "The operation identifier belongs to another inspection",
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
