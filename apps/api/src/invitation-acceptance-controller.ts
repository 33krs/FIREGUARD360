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
  UnsupportedMediaTypeException,
  UseGuards,
} from "@nestjs/common";
import { Throttle, ThrottlerGuard } from "@nestjs/throttler";
import type { PrismaClient } from "./generated/prisma/client";
import { AuthenticatedRoute, SESSION_ACCOUNT } from "./access";
import {
  acceptInvitation,
  acceptInvitationAsNewAccount,
  InvitationRejected,
  PasswordRejected,
} from "./invitation-acceptance";
import { isTrustedLoginOrigin } from "./login-origin";

interface AuthenticatedRequest {
  [SESSION_ACCOUNT]?: string;
}

function assertTrustedOrigin(origin: string | undefined): void {
  if (!isTrustedLoginOrigin(origin, process.env))
    throw new ForbiddenException();
}

function readJsonObject(
  contentType: string | undefined,
  body: unknown,
): Record<string, unknown> {
  if (contentType?.split(";", 1)[0].trim().toLowerCase() !== "application/json")
    throw new UnsupportedMediaTypeException();
  if (!body || typeof body !== "object")
    throw new BadRequestException("Invalid request");
  return body as Record<string, unknown>;
}

/** Not registered in the application until the invitation flow is ready. */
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
   * Before exposure this needs a public route marker, ThrottlerModule in the
   * registering module and trusted proxy settings for the client address. The
   * limit below only overrides a throttler named "default".
   */
  @Post("accept-new")
  @HttpCode(200)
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
