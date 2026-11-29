import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  Header,
  Headers,
  HttpCode,
  Inject,
  NotFoundException,
  Param,
  Patch,
  Req,
} from "@nestjs/common";
import type { PrismaClient } from "../../../generated/prisma/client";
import {
  isRole,
  REQUEST_ORGANIZATION,
  RequirePermission,
  SESSION_ACCOUNT,
} from "../../identidad";
import { NotAnAdministrator } from "../aplicacion/administrator";
import {
  assertTrustedOrigin,
  readJsonObject,
} from "../../../common/json-request";
import {
  changeMemberRole,
  listMembers,
  MemberNotFound,
  OwnMembership,
  removeMember,
} from "../aplicacion/members";
import { canonicalOrganizationId as canonicalUuid } from "../../../common/organization-scope";

interface OrganizationRequest {
  [SESSION_ACCOUNT]?: string;
  [REQUEST_ORGANIZATION]?: string;
}

/** The refusals shared by the routes that act on one member. */
function refusal(error: unknown): unknown {
  if (error instanceof NotAnAdministrator) return new ForbiddenException();
  if (error instanceof MemberNotFound) return new NotFoundException();
  if (error instanceof OwnMembership)
    return new ConflictException(error.message);
  return error;
}

@Controller("api/v1/organizations/:organizationId/members")
export class MemberController {
  constructor(@Inject("LOGIN_DATABASE") private readonly db: PrismaClient) {}

  /** Emails are personal data, so the answer must not be stored. */
  @Get()
  @Header("Cache-Control", "no-store")
  @RequirePermission("users:manage")
  async list(@Req() request: OrganizationRequest) {
    const organizationId = request[REQUEST_ORGANIZATION];
    if (!organizationId) throw new ForbiddenException();
    return { members: await listMembers(this.db, organizationId) };
  }

  @Patch(":memberId")
  @HttpCode(200)
  @RequirePermission("users:manage")
  async changeRole(
    @Param("memberId") identifier: string,
    @Body() body: unknown,
    @Req() request: OrganizationRequest,
    @Headers("content-type") contentType: string | undefined,
    @Headers("origin") origin: string | undefined,
  ) {
    assertTrustedOrigin(origin);
    const organizationId = request[REQUEST_ORGANIZATION];
    const changedByAccountId = request[SESSION_ACCOUNT];
    if (!organizationId || !changedByAccountId) throw new ForbiddenException();
    const memberId = canonicalUuid(identifier);
    if (!memberId) throw new NotFoundException();
    const { role } = readJsonObject(contentType, body);
    if (!isRole(role)) throw new BadRequestException("Invalid request");
    try {
      await changeMemberRole(this.db, {
        organizationId,
        memberId,
        role,
        changedByAccountId,
      });
    } catch (error) {
      throw refusal(error);
    }
    return { updated: true };
  }

  @Delete(":memberId")
  @HttpCode(200)
  @RequirePermission("users:manage")
  async remove(
    @Param("memberId") identifier: string,
    @Req() request: OrganizationRequest,
    @Headers("origin") origin: string | undefined,
  ) {
    assertTrustedOrigin(origin);
    const organizationId = request[REQUEST_ORGANIZATION];
    const removedByAccountId = request[SESSION_ACCOUNT];
    if (!organizationId || !removedByAccountId) throw new ForbiddenException();
    const memberId = canonicalUuid(identifier);
    if (!memberId) throw new NotFoundException();
    try {
      await removeMember(this.db, {
        organizationId,
        memberId,
        removedByAccountId,
      });
    } catch (error) {
      throw refusal(error);
    }
    return { removed: true };
  }
}
