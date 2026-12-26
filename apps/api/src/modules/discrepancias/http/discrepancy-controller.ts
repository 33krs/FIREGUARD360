import {
  Controller,
  ForbiddenException,
  Get,
  Header,
  Headers,
  HttpCode,
  Inject,
  NotFoundException,
  Param,
  Post,
  Req,
} from "@nestjs/common";
import type { PrismaClient } from "../../../generated/prisma/client";
import {
  REQUEST_ORGANIZATION,
  RequirePermission,
  SESSION_ACCOUNT,
} from "../../identidad";
import { NotAnInventoryManager } from "../../organizaciones";
import { assertTrustedOrigin } from "../../../common/json-request";
import { canonicalOrganizationId as canonicalUuid } from "../../../common/organization-scope";
import {
  closeDiscrepancy,
  DiscrepancyNotFound,
  listDiscrepancies,
} from "../aplicacion/discrepancies";

interface OrganizationRequest {
  [SESSION_ACCOUNT]?: string;
  [REQUEST_ORGANIZATION]?: string;
}

function refusal(error: unknown): unknown {
  if (error instanceof NotAnInventoryManager) return new ForbiddenException();
  if (error instanceof DiscrepancyNotFound) return new NotFoundException();
  return error;
}

@Controller("api/v1/organizations/:organizationId/discrepancies")
export class DiscrepancyController {
  constructor(@Inject("LOGIN_DATABASE") private readonly db: PrismaClient) {}

  /** What was refused and is not yet reviewed. */
  @Get()
  @Header("Cache-Control", "no-store")
  @RequirePermission("inventory:manage")
  async list(@Req() request: OrganizationRequest) {
    const organizationId = request[REQUEST_ORGANIZATION];
    if (!organizationId) throw new ForbiddenException();
    return {
      discrepancies: await listDiscrepancies(this.db, organizationId),
    };
  }

  @Post(":discrepancyId/closure")
  @HttpCode(200)
  @RequirePermission("inventory:manage")
  async close(
    @Param("discrepancyId") discrepancyId: string,
    @Req() request: OrganizationRequest,
    @Headers("origin") origin: string | undefined,
  ) {
    assertTrustedOrigin(origin);
    const organizationId = request[REQUEST_ORGANIZATION];
    const actorAccountId = request[SESSION_ACCOUNT];
    if (!organizationId || !actorAccountId) throw new ForbiddenException();
    const id = canonicalUuid(discrepancyId);
    if (!id) throw new NotFoundException();
    try {
      await closeDiscrepancy(this.db, { organizationId, actorAccountId, id });
    } catch (error) {
      throw refusal(error);
    }
    return { reviewed: true };
  }
}
