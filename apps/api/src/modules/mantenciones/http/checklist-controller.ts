import {
  Body,
  Controller,
  Get,
  Header,
  Headers,
  HttpCode,
  Inject,
  Param,
  Put,
  Req,
} from "@nestjs/common";
import type { PrismaClient } from "../../../generated/prisma/client";
import { RequirePermission } from "../../identidad";
import {
  assertTrustedOrigin,
  readJsonObject,
} from "../../../common/json-request";
import { getChecklist, replaceChecklist } from "../aplicacion/checklists";
import {
  changer,
  identifier,
  organization,
  refusal,
  type OrganizationRequest,
} from "./refusals";

@Controller("api/v1/organizations/:organizationId/maintenance/checklists")
export class ChecklistController {
  constructor(@Inject("LOGIN_DATABASE") private readonly db: PrismaClient) {}

  /** The checklist of a category, or `null` when it has none. */
  @Get(":categoryId")
  @RequirePermission("read")
  @Header("Cache-Control", "no-store")
  async read(
    @Param("categoryId") categoryIdentifier: string,
    @Req() request: OrganizationRequest,
  ) {
    const organizationId = organization(request);
    const categoryId = identifier(categoryIdentifier);
    try {
      return {
        checklist: await getChecklist(this.db, organizationId, categoryId),
      };
    } catch (error) {
      throw refusal(error);
    }
  }

  /**
   * Set it: `items`, a list of 1 to 50 of `text` and `critical`, in the order
   * they are looked at. It replaces the one there was.
   */
  @Put(":categoryId")
  @HttpCode(200)
  @RequirePermission("maintenance:manage")
  async replace(
    @Param("categoryId") categoryIdentifier: string,
    @Body() body: unknown,
    @Req() request: OrganizationRequest,
    @Headers("content-type") contentType: string | undefined,
    @Headers("origin") origin: string | undefined,
  ) {
    assertTrustedOrigin(origin);
    const who = changer(request);
    const categoryId = identifier(categoryIdentifier);
    const fields = readJsonObject(contentType, body);
    try {
      return {
        checklist: await replaceChecklist(this.db, {
          ...who,
          categoryId,
          fields,
        }),
      };
    } catch (error) {
      throw refusal(error);
    }
  }
}
