import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Header,
  Headers,
  Inject,
  Param,
  Post,
  Query,
  Req,
} from "@nestjs/common";
import type { PrismaClient } from "../../../generated/prisma/client";
import { AppMayChange, isFromApp, RequirePermission } from "../../identidad";
import {
  assertTrustedOrigin,
  readJsonObject,
} from "../../../common/json-request";
import {
  listInspections,
  readInspection,
  recordInspection,
} from "../aplicacion/inspections";
import {
  changer,
  identifier,
  organization,
  refusal,
  type OrganizationRequest,
} from "./refusals";

@Controller("api/v1/organizations/:organizationId/maintenance/inspections")
export class InspectionController {
  constructor(@Inject("LOGIN_DATABASE") private readonly db: PrismaClient) {}

  /** A page, newest first: `assetId` and `cursor`. */
  @Get()
  @RequirePermission("read")
  @Header("Cache-Control", "no-store")
  async list(
    @Req() request: OrganizationRequest,
    @Query() query: Record<string, unknown>,
  ) {
    const organizationId = organization(request);
    try {
      return await listInspections(this.db, organizationId, query);
    } catch (error) {
      throw refusal(error);
    }
  }

  @Get(":inspectionId")
  @RequirePermission("read")
  @Header("Cache-Control", "no-store")
  async read(
    @Param("inspectionId") inspectionIdentifier: string,
    @Req() request: OrganizationRequest,
  ) {
    const organizationId = organization(request);
    const inspectionId = identifier(inspectionIdentifier);
    try {
      return {
        inspection: await readInspection(this.db, organizationId, inspectionId),
      };
    } catch (error) {
      throw refusal(error);
    }
  }

  /**
   * Record an inspection of `assetId` against the `version` of the checklist
   * that was read, with `operationId` (the client's, so a retry is safe) and
   * `results`, one `{ answer, note }` for each item. It is signed by the
   * session's account; a failed critical item opens a corrective order.
   */
  @Post()
  @RequirePermission("inspection:record")
  @AppMayChange()
  async record(
    @Body() body: unknown,
    @Req() request: OrganizationRequest,
    @Headers("content-type") contentType: string | undefined,
    @Headers("origin") origin: string | undefined,
    @Headers("authorization") authorization?: string,
  ) {
    const app = isFromApp(authorization);
    if (!app) assertTrustedOrigin(origin);
    const who = changer(request);
    const fields = readJsonObject(contentType, body);
    // Only the app records without signal, so only it says how long ago.
    if (!app && fields.secondsAgo !== undefined)
      throw new BadRequestException("Invalid request");
    try {
      return {
        inspection: await recordInspection(this.db, { ...who, fields }),
      };
    } catch (error) {
      throw refusal(error);
    }
  }
}
