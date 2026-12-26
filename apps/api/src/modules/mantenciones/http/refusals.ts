import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from "@nestjs/common";
import { REQUEST_ORGANIZATION, SESSION_ACCOUNT } from "../../identidad";
import { NotAMaintenanceManager, NotAnInspector } from "../../organizaciones";
import { canonicalOrganizationId as canonicalUuid } from "../../../common/organization-scope";
import {
  InspectionNotFound,
  InvalidMaintenance,
  MaintenanceAssetNotFound,
  MaintenanceCategoryNotFound,
  MaintenanceRefused,
  OrderNotFound,
  PlanNotFound,
} from "../aplicacion/refusals";
import { keptResponse, KeptForReview } from "../../discrepancias";

export interface OrganizationRequest {
  [SESSION_ACCOUNT]?: string;
  [REQUEST_ORGANIZATION]?: string;
}

/** What the use cases refuse, as the API answers it. */
export function refusal(error: unknown): unknown {
  if (error instanceof KeptForReview) return keptResponse(error, refusal);
  if (
    error instanceof NotAMaintenanceManager ||
    error instanceof NotAnInspector
  )
    return new ForbiddenException();
  if (error instanceof InvalidMaintenance)
    return new BadRequestException("Invalid request");
  if (
    error instanceof PlanNotFound ||
    error instanceof InspectionNotFound ||
    error instanceof OrderNotFound ||
    error instanceof MaintenanceAssetNotFound ||
    error instanceof MaintenanceCategoryNotFound
  )
    return new NotFoundException();
  if (error instanceof MaintenanceRefused)
    return new ConflictException({
      message: error.message,
      reason: error.reason,
    });
  return error;
}

/** From the guard, never from the raw parameters. */
export function organization(request: OrganizationRequest): string {
  const organizationId = request[REQUEST_ORGANIZATION];
  if (!organizationId) throw new ForbiddenException();
  return organizationId;
}

/** Both come from the guard, never from the request body or raw parameters. */
export function changer(request: OrganizationRequest) {
  const organizationId = organization(request);
  const actorAccountId = request[SESSION_ACCOUNT];
  if (!actorAccountId) throw new ForbiddenException();
  return { organizationId, actorAccountId };
}

/** What cannot be an identifier names nothing. */
export function identifier(value: string): string {
  const id = canonicalUuid(value);
  if (!id) throw new NotFoundException();
  return id;
}
