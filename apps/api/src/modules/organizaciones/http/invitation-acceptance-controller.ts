import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Headers,
  HttpCode,
  HttpException,
  HttpStatus,
  Inject,
  Post,
  Req,
  UnauthorizedException,
  UseGuards,
} from "@nestjs/common";
import { Throttle, ThrottlerGuard } from "@nestjs/throttler";
import type { PrismaClient } from "../../../generated/prisma/client";
import {
  AuthenticatedRoute,
  PublicRoute,
  SESSION_ACCOUNT,
} from "../../identidad";
import {
  acceptInvitation,
  acceptInvitationAsNewAccount,
  acceptInvitationWithPassword,
  InvitationRejected,
  PasswordRejected,
} from "../aplicacion/invitation-acceptance";
import {
  assertTrustedOrigin,
  readJsonObject,
} from "../../../common/json-request";

interface AuthenticatedRequest {
  [SESSION_ACCOUNT]?: string;
}

/** The public routes take the same body, from the application's origin only. */
function readTokenAndPassword(
  body: unknown,
  contentType: string | undefined,
  origin: string | undefined,
) {
  assertTrustedOrigin(origin);
  const { token, password } = readJsonObject(contentType, body);
  if (typeof token !== "string" || typeof password !== "string")
    throw new BadRequestException("Invalid request");
  return { token, password };
}

/** Each route states its own access: only "accept" has a session. */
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
    const { token, password } = readTokenAndPassword(body, contentType, origin);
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

  /**
   * Public: for an account that already exists. The token says which one and its
   * password proves who asks; no session is created. Wrong passwords count
   * toward the same lockout as login.
   */
  @Post("accept-existing")
  @HttpCode(200)
  @PublicRoute()
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  async acceptExisting(
    @Body() body: unknown,
    @Headers("content-type") contentType: string | undefined,
    @Headers("origin") origin: string | undefined,
  ) {
    const { token, password } = readTokenAndPassword(body, contentType, origin);
    let result;
    try {
      result = await acceptInvitationWithPassword(this.db, token, password);
    } catch (error) {
      if (error instanceof InvitationRejected)
        throw new BadRequestException("Invitation failed");
      throw error;
    }
    if (result === "rate_limited")
      throw new HttpException(
        "Too many requests",
        HttpStatus.TOO_MANY_REQUESTS,
      );
    if (result === "wrong_password")
      throw new UnauthorizedException("Invalid credentials");
    return { accepted: true };
  }
}
