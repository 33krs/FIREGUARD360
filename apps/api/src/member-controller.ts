import {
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
  Req,
} from "@nestjs/common";
import type { PrismaClient } from "./generated/prisma/client";
import {
  REQUEST_ORGANIZATION,
  RequirePermission,
  SESSION_ACCOUNT,
} from "./access";
import { NotAnAdministrator } from "./administrator";
import { assertTrustedOrigin } from "./json-request";
import {
  listMembers,
  MemberNotFound,
  OwnMembership,
  removeMember,
} from "./members";
import { canonicalOrganizationId as canonicalUuid } from "./organization-scope";

interface OrganizationRequest {
  [SESSION_ACCOUNT]?: string;
  [REQUEST_ORGANIZATION]?: string;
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
      if (error instanceof NotAnAdministrator) throw new ForbiddenException();
      if (error instanceof MemberNotFound) throw new NotFoundException();
      if (error instanceof OwnMembership)
        throw new ConflictException(error.message);
      throw error;
    }
    return { removed: true };
  }
}
