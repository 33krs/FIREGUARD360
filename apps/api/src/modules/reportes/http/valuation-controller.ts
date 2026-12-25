import {
  Controller,
  ForbiddenException,
  Get,
  Header,
  Inject,
  NotFoundException,
  Param,
  Req,
} from "@nestjs/common";
import type { PrismaClient } from "../../../generated/prisma/client";
import { canonicalOrganizationId as canonicalUuid } from "../../../common/organization-scope";
import { REQUEST_ORGANIZATION, RequirePermission } from "../../identidad";
import { AssetNotFound } from "../../inventario";
import { valueAsset, valueInventory } from "../aplicacion/valuation";

interface OrganizationRequest {
  [REQUEST_ORGANIZATION]?: string;
}

/** From the guard, never from the raw parameters. */
function organization(request: OrganizationRequest): string {
  const organizationId = request[REQUEST_ORGANIZATION];
  if (!organizationId) throw new ForbiddenException();
  return organizationId;
}

/** Worked out when asked: a value changes with the day. */
@Controller("api/v1/organizations/:organizationId")
export class ValuationController {
  constructor(@Inject("LOGIN_DATABASE") private readonly db: PrismaClient) {}

  @Get("valuation")
  @RequirePermission("read")
  @Header("Cache-Control", "no-store")
  async inventory(@Req() request: OrganizationRequest) {
    return { valuation: await valueInventory(this.db, organization(request)) };
  }

  @Get("assets/:assetId/valuation")
  @RequirePermission("read")
  @Header("Cache-Control", "no-store")
  async asset(
    @Param("assetId") identifier: string,
    @Req() request: OrganizationRequest,
  ) {
    const organizationId = organization(request);
    // What cannot be an identifier names no asset.
    const assetId = canonicalUuid(identifier);
    if (!assetId) throw new NotFoundException();
    try {
      return { valuation: await valueAsset(this.db, organizationId, assetId) };
    } catch (error) {
      if (error instanceof AssetNotFound) throw new NotFoundException();
      throw error;
    }
  }
}
