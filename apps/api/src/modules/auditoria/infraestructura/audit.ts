import type {
  AssetGroup,
  AssetState,
  Prisma,
  UserRole,
} from "../../../generated/prisma/client";
import type { OrganizationTransaction } from "../../../common/organization-scope";

/** What a record keeps of a category, of a place, of an asset and of a person. */
type CategoryState = { name: string; group: AssetGroup };
type PlaceState = { name: string; parentId: string | null };
/**
 * What a record keeps of a person: whether they are active and the member they
 * are, never their name or their RUT. A record cannot be changed, so a name in
 * one could never be anonymized.
 */
type PersonState = { active: boolean; userId: string | null };
type PersonField = "name" | "rut" | "active" | "userId";
/** Where an asset is: in a place or inside a cart, the other is null. */
type Whereabouts = { placeId: string | null; containerId: string | null };
type AssetSnapshot = {
  code: string;
  name: string;
  categoryId: string;
  /** In a place or inside a cart, never both: the other is null. */
  placeId: string | null;
  containerId: string | null;
  state: AssetState;
  brand: string | null;
  model: string | null;
  serialNumber: string | null;
  acquisitionDate: string | null;
  expiryDate: string | null;
  cost: number | null;
  usefulLifeMonths: number | null;
  residualValue: number;
};

/**
 * What a record keeps of a maintenance plan: what it covers, how often and since
 * when, never its name, which is free text and may name people.
 */
type PlanState = {
  categoryId: string | null;
  assetId: string | null;
  intervalMonths: number | null;
  intervalDays: number | null;
  /** `YYYY-MM-DD`. */
  firstDate: string;
  active: boolean;
};
type PlanField =
  "name" | "intervalMonths" | "intervalDays" | "firstDate" | "active";

/**
 * What a record keeps of a checklist: the category, its version and how many
 * items it has and how many are critical, never their texts, which are free
 * text.
 */
type ChecklistState = {
  categoryId: string;
  version: number;
  items: number;
  criticalItems: number;
};

/**
 * What a record keeps of an inspection: of which asset, how it ended and the
 * order it opened, never the notes, which are free text and may name people.
 */
type InspectionState = {
  assetId: string;
  outcome: "APROBADA" | "REPROBADA";
  correctiveOrderId: string | null;
};

/**
 * What a record keeps of a work order: what it is for and the state the asset
 * is left in, never its reason, which is free text and may name people. It is
 * what the migration of the orders wrote for the assets already in maintenance.
 */
type OrderState = {
  assetId: string;
  kind: "PREVENTIVA" | "CORRECTIVA";
  planId: string | null;
  assetState: AssetState;
};

/**
 * What each event keeps. Records cannot be changed or removed, so they hold
 * identifiers, roles, times, the names of inventory categories and places, the
 * record of assets and the state of people only: never emails, passwords,
 * tokens, or the name or RUT of a person.
 */
export type AuditEntry = { organizationId: string; entityId: string } & (
  | {
      action: "administrator.bootstrapped";
      /** A server operator, who has no account. */
      actorAccountId: null;
      after: { accountId: string; role: UserRole };
    }
  | {
      action: "organization.created";
      /** A server operator, who has no account. */
      actorAccountId: null;
    }
  | {
      action: "member.role_changed";
      actorAccountId: string;
      before: { role: UserRole };
      after: { role: UserRole };
    }
  | {
      action: "member.removed";
      actorAccountId: string;
      before: { accountId: string | null; role: UserRole };
    }
  | {
      action: "invitation.issued";
      /** Null when a server operator invited the first administrator. */
      actorAccountId: string | null;
      after: { role: UserRole; expiresAt: string };
    }
  | {
      action: "invitation.revoked";
      /** Null when a server operator erased the invited email. */
      actorAccountId: string | null;
      before: { expiresAt: string };
      after: { expiresAt: string };
    }
  | {
      action: "invitation.accepted";
      actorAccountId: string;
      before: { consumedAt: null };
      after: { consumedAt: string; accountId: string; role: UserRole };
    }
  | {
      action: "category.created";
      actorAccountId: string;
      after: CategoryState;
    }
  | {
      action: "category.updated";
      actorAccountId: string;
      before: CategoryState;
      after: CategoryState;
    }
  | {
      action: "place.created";
      actorAccountId: string;
      after: PlaceState;
    }
  | {
      action: "place.updated";
      actorAccountId: string;
      before: PlaceState;
      after: PlaceState;
    }
  | {
      action: "person.created";
      actorAccountId: string;
      after: PersonState;
    }
  | {
      /** `changed` names the fields, not what they held. */
      action: "person.updated";
      actorAccountId: string;
      before: PersonState;
      after: PersonState & { changed: PersonField[] };
    }
  | {
      action: "person.erased";
      actorAccountId: string;
      before: PersonState;
      after: PersonState & { changed: PersonField[] };
    }
  | {
      action: "asset.created";
      actorAccountId: string;
      after: AssetSnapshot;
    }
  | {
      action: "asset.updated";
      actorAccountId: string;
      before: AssetSnapshot;
      after: AssetSnapshot;
    }
  | {
      /** Neither the old token nor the new one is kept. */
      action: "asset.qr_regenerated";
      actorAccountId: string;
    }
  | {
      /**
       * For good: what changes is the state, the day and the reason. What was
       * inside a cart is taken out to the cart's place, and both are recorded.
       */
      action: "asset.decommissioned";
      actorAccountId: string;
      before: { state: AssetState; containerId?: string };
      after: {
        state: "DE_BAJA";
        /** `YYYY-MM-DD`. */
        decommissionedOn: string;
        decommissionReason: string;
        containerId?: null;
        placeId?: string;
      };
    }
  | {
      /** Deleted as registered by mistake; the record is what it was. */
      action: "asset.deleted";
      actorAccountId: string;
      before: AssetSnapshot;
    }
  /* A photo is recorded by its identifier alone, never the image. */
  | {
      action: "asset.photo_added";
      actorAccountId: string;
      after: { photoId: string };
    }
  | {
      /** `after` names the photo that became the main one in its place. */
      action: "asset.photo_removed";
      actorAccountId: string;
      before: { photoId: string };
      after?: { mainPhotoId: string };
    }
  | {
      action: "asset.main_photo_changed";
      actorAccountId: string;
      before: { photoId: string | null };
      after: { photoId: string };
    }
  /*
   * A movement is recorded by identifiers and days alone, with the movement as
   * the entity: never its note, which is free text and may name people.
   */
  | {
      action: "movement.assigned";
      actorAccountId: string;
      after: {
        assetId: string;
        personId: string;
        /** `YYYY-MM-DD`. */
        dueOn: string | null;
      };
    }
  | {
      /** `before` is where it was kept, `after` where it went. */
      action: "movement.returned";
      actorAccountId: string;
      before: Whereabouts;
      after: Whereabouts & { assetId: string; personId: string };
    }
  | {
      action: "movement.transferred";
      actorAccountId: string;
      before: Whereabouts;
      after: Whereabouts & { assetId: string };
    }
  /*
   * A plan is recorded by what it covers and when, never by its name, which is
   * free text.
   */
  | {
      action: "maintenance_plan.created";
      actorAccountId: string;
      after: PlanState;
    }
  | {
      /** `changed` names the fields, not what they held. */
      action: "maintenance_plan.updated";
      actorAccountId: string;
      before: PlanState;
      after: PlanState & { changed: PlanField[] };
    }
  /*
   * A checklist is recorded by its size, and an inspection by how it ended: what
   * was written in them is free text. The order a failed critical item opens is
   * recorded with the others, as `work_order.opened`.
   */
  | {
      action: "checklist.replaced";
      actorAccountId: string;
      after: ChecklistState;
    }
  | {
      action: "inspection.recorded";
      actorAccountId: string;
      after: InspectionState;
    }
  /*
   * An order is opened, and then carried out or cancelled. One recorded as
   * carried out from the start, such as a repair already made, has only the
   * second record.
   */
  | {
      action: "work_order.opened";
      actorAccountId: string;
      after: OrderState;
    }
  /*
   * What the app did without signal and was refused, kept and then reviewed:
   * never what was asked, which holds free text.
   */
  | {
      action: "discrepancy.recorded" | "discrepancy.closed";
      actorAccountId: string;
      after: {
        assetId: string;
        kind: "ASIGNACION" | "DEVOLUCION" | "INSPECCION";
      };
    }
  | {
      action: "work_order.done";
      actorAccountId: string;
      /** `doneOn` is `YYYY-MM-DD`. */
      after: OrderState & { doneOn: string };
    }
  | {
      action: "work_order.cancelled";
      actorAccountId: string;
      after: OrderState;
    }
);

const ENTITY_TYPES = {
  "administrator.bootstrapped": "User",
  "organization.created": "Organization",
  "member.role_changed": "User",
  "member.removed": "User",
  "invitation.issued": "Invitation",
  "invitation.revoked": "Invitation",
  "invitation.accepted": "Invitation",
  "category.created": "Category",
  "category.updated": "Category",
  "place.created": "Place",
  "place.updated": "Place",
  "person.created": "Person",
  "person.updated": "Person",
  "person.erased": "Person",
  "asset.created": "Asset",
  "asset.updated": "Asset",
  "asset.qr_regenerated": "Asset",
  "asset.decommissioned": "Asset",
  "asset.deleted": "Asset",
  "asset.photo_added": "Asset",
  "asset.photo_removed": "Asset",
  "asset.main_photo_changed": "Asset",
  "movement.assigned": "Movement",
  "movement.returned": "Movement",
  "movement.transferred": "Movement",
  "maintenance_plan.created": "MaintenancePlan",
  "maintenance_plan.updated": "MaintenancePlan",
  "checklist.replaced": "Checklist",
  "inspection.recorded": "Inspection",
  "work_order.opened": "WorkOrder",
  "work_order.done": "WorkOrder",
  "work_order.cancelled": "WorkOrder",
  "discrepancy.recorded": "Discrepancy",
  "discrepancy.closed": "Discrepancy",
} satisfies Record<AuditEntry["action"], Prisma.ModelName>;

function toRow(entry: AuditEntry) {
  return { ...entry, entityType: ENTITY_TYPES[entry.action] };
}

/** Call inside the transaction that makes the change, so both happen or neither. */
export async function recordAudit(
  tx: Pick<OrganizationTransaction, "auditEvent">,
  entry: AuditEntry,
): Promise<void> {
  await tx.auditEvent.create({ data: toRow(entry) });
}

/** Like `recordAudit`, in one statement however many entries there are. */
export async function recordAudits(
  tx: Pick<OrganizationTransaction, "auditEvent">,
  entries: AuditEntry[],
): Promise<void> {
  await tx.auditEvent.createMany({ data: entries.map(toRow) });
}
