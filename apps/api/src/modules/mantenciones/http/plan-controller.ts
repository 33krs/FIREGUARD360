import {
  Body,
  Controller,
  Get,
  Header,
  Headers,
  HttpCode,
  Inject,
  Param,
  Patch,
  Post,
  Req,
} from "@nestjs/common";
import type { PrismaClient } from "../../../generated/prisma/client";
import { RequirePermission } from "../../identidad";
import {
  assertTrustedOrigin,
  readJsonObject,
} from "../../../common/json-request";
import {
  createPlan,
  listPlans,
  readPlan,
  updatePlan,
} from "../aplicacion/plans";
import {
  changer,
  identifier,
  organization,
  refusal,
  type OrganizationRequest,
} from "./refusals";

@Controller("api/v1/organizations/:organizationId/maintenance/plans")
export class PlanController {
  constructor(@Inject("LOGIN_DATABASE") private readonly db: PrismaClient) {}

  /** Every plan, archived ones too, by name. */
  @Get()
  @RequirePermission("read")
  @Header("Cache-Control", "no-store")
  async list(@Req() request: OrganizationRequest) {
    const organizationId = organization(request);
    try {
      return { plans: await listPlans(this.db, organizationId) };
    } catch (error) {
      throw refusal(error);
    }
  }

  @Get(":planId")
  @RequirePermission("read")
  @Header("Cache-Control", "no-store")
  async read(
    @Param("planId") planIdentifier: string,
    @Req() request: OrganizationRequest,
  ) {
    const organizationId = organization(request);
    const planId = identifier(planIdentifier);
    try {
      return { plan: await readPlan(this.db, organizationId, planId) };
    } catch (error) {
      throw refusal(error);
    }
  }

  /** For a category or an asset: `name`, one interval and `firstDate`. */
  @Post()
  @RequirePermission("maintenance:manage")
  async create(
    @Body() body: unknown,
    @Req() request: OrganizationRequest,
    @Headers("content-type") contentType: string | undefined,
    @Headers("origin") origin: string | undefined,
  ) {
    assertTrustedOrigin(origin);
    const who = changer(request);
    const fields = readJsonObject(contentType, body);
    try {
      return { plan: await createPlan(this.db, { ...who, fields }) };
    } catch (error) {
      throw refusal(error);
    }
  }

  /** Only the fields sent change; what the plan covers is not one of them. */
  @Patch(":planId")
  @HttpCode(200)
  @RequirePermission("maintenance:manage")
  async update(
    @Param("planId") planIdentifier: string,
    @Body() body: unknown,
    @Req() request: OrganizationRequest,
    @Headers("content-type") contentType: string | undefined,
    @Headers("origin") origin: string | undefined,
  ) {
    assertTrustedOrigin(origin);
    const who = changer(request);
    const planId = identifier(planIdentifier);
    const fields = readJsonObject(contentType, body);
    try {
      return {
        plan: await updatePlan(this.db, { ...who, planId, fields }),
      };
    } catch (error) {
      throw refusal(error);
    }
  }
}
