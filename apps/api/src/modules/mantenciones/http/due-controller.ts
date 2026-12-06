import { Controller, Get, Header, Inject, Req } from "@nestjs/common";
import type { PrismaClient } from "../../../generated/prisma/client";
import { RequirePermission } from "../../identidad";
import { listDue } from "../aplicacion/due";
import { organization, refusal, type OrganizationRequest } from "./refusals";

@Controller("api/v1/organizations/:organizationId/maintenance/due")
export class DueController {
  constructor(@Inject("LOGIN_DATABASE") private readonly db: PrismaClient) {}

  /** What is due and what is late, from the earliest day. */
  @Get()
  @RequirePermission("read")
  // It changes with the day, and with every order carried out.
  @Header("Cache-Control", "no-store")
  async list(@Req() request: OrganizationRequest) {
    const organizationId = organization(request);
    try {
      return { due: await listDue(this.db, organizationId) };
    } catch (error) {
      throw refusal(error);
    }
  }
}
