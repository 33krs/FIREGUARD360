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
import type { PrismaClient } from "../../../generated/prisma/client";
import {
  REQUEST_ORGANIZATION,
  RequirePermission,
  SESSION_ACCOUNT,
} from "../../identidad";
import { assertTrustedOrigin } from "../../../common/json-request";
import { canonicalOrganizationId as canonicalUuid } from "../../../common/organization-scope";
import {
  InvitationAlreadyAccepted,
  InvitationNotPending,
  listPendingInvitations,
  revokeInvitation,
} from "../aplicacion/pending-invitations";

interface OrganizationRequest {
  [SESSION_ACCOUNT]?: string;
  [REQUEST_ORGANIZATION]?: string;
}

@Controller("api/v1/organizations/:organizationId/invitations")
export class PendingInvitationController {
  constructor(@Inject("LOGIN_DATABASE") private readonly db: PrismaClient) {}

  /** Emails are personal data, so the answer must not be stored. */
  @Get()
  @Header("Cache-Control", "no-store")
  @RequirePermission("users:manage")
  async list(@Req() request: OrganizationRequest) {
    const organizationId = request[REQUEST_ORGANIZATION];
    if (!organizationId) throw new ForbiddenException();
    const pending = await listPendingInvitations(this.db, organizationId);
    return {
      invitations: pending.map(({ id, emailCanonical, role, expiresAt }) => ({
        id,
        email: emailCanonical,
        role,
        expiresAt,
      })),
    };
  }

  @Delete(":invitationId")
  @HttpCode(200)
  @RequirePermission("users:manage")
  async revoke(
    @Param("invitationId") identifier: string,
    @Req() request: OrganizationRequest,
    @Headers("origin") origin: string | undefined,
  ) {
    assertTrustedOrigin(origin);
    const organizationId = request[REQUEST_ORGANIZATION];
    const revokedByAccountId = request[SESSION_ACCOUNT];
    if (!organizationId || !revokedByAccountId) throw new ForbiddenException();
    const invitationId = canonicalUuid(identifier);
    if (!invitationId) throw new NotFoundException();
    try {
      await revokeInvitation(this.db, {
        organizationId,
        invitationId,
        revokedByAccountId,
      });
    } catch (error) {
      if (error instanceof InvitationAlreadyAccepted)
        throw new ConflictException(error.message);
      if (error instanceof InvitationNotPending) throw new NotFoundException();
      throw error;
    }
    return { revoked: true };
  }
}
