import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Headers,
  HttpCode,
  Inject,
  Post,
  Req,
  UseGuards,
} from "@nestjs/common";
import { Throttle, ThrottlerGuard } from "@nestjs/throttler";
import type { PrismaClient } from "./generated/prisma/client";
import { AuthenticatedRoute, PublicRoute, SESSION_ACCOUNT } from "./access";
import {
  acceptInvitation,
  acceptInvitationAsNewAccount,
  InvitationRejected,
  PasswordRejected,
} from "./invitation-acceptance";
import { assertTrustedOrigin, readJsonObject } from "./json-request";

interface AuthenticatedRequest {
  [SESSION_ACCOUNT]?: string;
}

/** Each route states its own access: a new account cannot have a session. */
@Controller("api/v1/invitations")
export class InvitationAcceptanceController {
  constructor(@Inject("LOGIN_DATABASE") private readonly db: PrismaClient) {}

  @Post("accept")
  @HttpCode(200)
  @AuthenticatedRoute()
  async accept(
    @Body() body: unknown,
    @Req() request: AuthenticatedRequest,
    @Headers("content-type") contentType: string | undefined,
    @Headers("origin") origin: string | undefined,
  ) {
    assertTrustedOrigin(origin);
    const accountId = request[SESSION_ACCOUNT];
    if (!accountId) throw new ForbiddenException();
    const { token } = readJsonObject(contentType, body);
    if (typeof token !== "string")
      throw new BadRequestException("Invalid request");
    try {
      await acceptInvitation(this.db, token, accountId);
    } catch (error) {
      if (error instanceof InvitationRejected)
        throw new BadRequestException("Invitation failed");
      throw error;
    }
    return { accepted: true };
  }

  /**
   * Public: the invitation token is the only proof of identity. Requests are
   * limited per client address; the limit overrides the "default" throttler.
   */
  @Post("accept-new")
  @HttpCode(200)
  @PublicRoute()
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  async acceptNew(
    @Body() body: unknown,
    @Headers("content-type") contentType: string | undefined,
    @Headers("origin") origin: string | undefined,
  ) {
    assertTrustedOrigin(origin);
    const { token, password } = readJsonObject(contentType, body);
    if (typeof token !== "string" || typeof password !== "string")
      throw new BadRequestException("Invalid request");
    try {
      await acceptInvitationAsNewAccount(this.db, token, password);
    } catch (error) {
      if (error instanceof PasswordRejected)
        throw new BadRequestException(error.message);
      if (error instanceof InvitationRejected)
        throw new BadRequestException("Invitation failed");
      throw error;
    }
    return { accepted: true };
  }
}
