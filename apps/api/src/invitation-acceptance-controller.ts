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
} from "@nestjs/common";
import type { PrismaClient } from "./generated/prisma/client";
import { AuthenticatedRoute, SESSION_ACCOUNT } from "./access";
import { acceptInvitation, InvitationRejected } from "./invitation-acceptance";
import { isTrustedLoginOrigin } from "./login-origin";

interface AuthenticatedRequest {
  [SESSION_ACCOUNT]?: string;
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
    if (!isTrustedLoginOrigin(origin, process.env))
      throw new ForbiddenException();
    const accountId = request[SESSION_ACCOUNT];
    if (!accountId) throw new ForbiddenException();
    if (
      contentType?.split(";", 1)[0].trim().toLowerCase() !== "application/json"
    )
      throw new UnsupportedMediaTypeException();
    if (
      !body ||
      typeof body !== "object" ||
      !("token" in body) ||
      typeof body.token !== "string"
    )
      throw new BadRequestException("Invalid request");
    try {
      await acceptInvitation(this.db, body.token, accountId);
    } catch (error) {
      if (error instanceof InvitationRejected)
        throw new BadRequestException("Invitation failed");
      throw error;
    }
    return { accepted: true };
  }
}
