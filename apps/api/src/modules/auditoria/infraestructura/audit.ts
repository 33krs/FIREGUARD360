import type {
  AssetGroup,
  Prisma,
  UserRole,
} from "../../../generated/prisma/client";
import type { OrganizationTransaction } from "../../../common/organization-scope";

/** What a record keeps of a category and of a place. */
type CategoryState = { name: string; group: AssetGroup };
type PlaceState = { name: string; parentId: string | null };

/**
 * What each event keeps. Records cannot be changed or removed, so they hold
 * identifiers, roles, times and the names of inventory categories and places
 * only: never emails, passwords or tokens.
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
      actorAccountId: string;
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
