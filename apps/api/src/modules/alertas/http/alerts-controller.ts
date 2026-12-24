import {
  Controller,
  ForbiddenException,
  Get,
  Header,
  Inject,
  Req,
} from "@nestjs/common";
import type { PrismaClient } from "../../../generated/prisma/client";
import { REQUEST_ORGANIZATION, RequirePermission } from "../../identidad";
import { listStandingAlerts } from "../aplicacion/inbox";

@Controller("api/v1/organizations/:organizationId/alerts")
export class AlertsController {
  constructor(@Inject("LOGIN_DATABASE") private readonly db: PrismaClient) {}

  /** What still stands today, from the earliest day. */
  @Get()
  @RequirePermission("read")
  // It changes with the day, and with what is done about each one.
  @Header("Cache-Control", "no-store")
  async list(@Req() request: { [REQUEST_ORGANIZATION]?: string }) {
    // From the guard, never from the raw parameters.
    const organizationId = request[REQUEST_ORGANIZATION];
    if (!organizationId) throw new ForbiddenException();
    return { alerts: await listStandingAlerts(this.db, organizationId) };
  }
}
