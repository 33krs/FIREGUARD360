import {
  BadRequestException,
  Controller,
  ForbiddenException,
  Get,
  Header,
  Inject,
  Query,
  Req,
  Res,
  ServiceUnavailableException,
  StreamableFile,
} from "@nestjs/common";
import type { PrismaClient } from "../../../generated/prisma/client";
import { createAdmission } from "../../../common/concurrency-gate";
import { REQUEST_ORGANIZATION, RequirePermission } from "../../identidad";
import { InvalidAsset } from "../../inventario";
import { exportAssets } from "../aplicacion/export-assets";
import type { Workbooks } from "../aplicacion/ports";
import { WORKBOOKS } from "./import-controller";
import { XLSX } from "./xlsx";

/** A whole inventory is held in memory while its file is made. */
const AT_ONCE = 1;
const RETRY_SECONDS = 5;

interface OrganizationRequest {
  [REQUEST_ORGANIZATION]?: string;
}

/** The one Express method used here, so Express types are not required. */
interface ResponseHeaders {
  setHeader(name: string, value: string): unknown;
}

@Controller("api/v1/organizations/:organizationId/exports")
export class ExportController {
  private readonly making = createAdmission(AT_ONCE);

  constructor(
    @Inject("LOGIN_DATABASE") private readonly db: PrismaClient,
    @Inject(WORKBOOKS) private readonly workbooks: Workbooks,
  ) {}

  /** Takes what the list of assets takes, but its `cursor`. */
  @Get("inventory")
  @RequirePermission("inventory:manage")
  @Header("Cache-Control", "no-store")
  async inventory(
    @Req() request: OrganizationRequest,
    @Query() query: Record<string, unknown>,
    @Res({ passthrough: true }) response: ResponseHeaders,
  ) {
    // From the guard, never from the raw parameters.
    const organizationId = request[REQUEST_ORGANIZATION];
    if (!organizationId) throw new ForbiddenException();
    const leave = this.making.enter();
    if (!leave) {
      response.setHeader("Retry-After", String(RETRY_SECONDS));
      throw new ServiceUnavailableException(
        "An export is already being made; try again shortly",
      );
    }
    try {
      const file = await exportAssets(
        this.db,
        this.workbooks,
        organizationId,
        query,
      );
      return new StreamableFile(file, {
        type: XLSX,
        disposition: 'attachment; filename="inventario.xlsx"',
        length: file.length,
      });
    } catch (error) {
      if (error instanceof InvalidAsset)
        throw new BadRequestException("Invalid request");
      throw error;
    } finally {
      leave();
    }
  }
}
