import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
  Headers,
  HttpCode,
  HttpException,
  HttpStatus,
  Inject,
  Post,
  Req,
} from "@nestjs/common";
import type { PrismaClient, UserRole } from "./generated/prisma/client";
import {
  REQUEST_ORGANIZATION,
  RequirePermission,
  ROLE_PERMISSIONS,
  SESSION_ACCOUNT,
} from "./access";
import { NotAnAdministrator } from "./administrator";
import { isMailbox, normalizeEmail } from "./email";
import {
  InvitationConflict,
  InvitationLimitReached,
  queueInvitation,
} from "./invitation-outbox";
import { assertTrustedOrigin, readJsonObject } from "./json-request";
import type { createOutboxCipher } from "./outbox-encryption";

const MAX_EMAIL_LENGTH = 254;

interface OrganizationRequest {
  [SESSION_ACCOUNT]?: string;
  [REQUEST_ORGANIZATION]?: string;
}

function isRole(value: unknown): value is UserRole {
  return typeof value === "string" && Object.hasOwn(ROLE_PERMISSIONS, value);
}

/** Reject here what the mail sender would never be able to send. */
function isInvitable(email: unknown): email is string {
  if (typeof email !== "string") return false;
  const normalized = normalizeEmail(email);
  return normalized.length <= MAX_EMAIL_LENGTH && isMailbox(normalized);
}

@Controller("api/v1/organizations/:organizationId/invitations")
export class InvitationController {
  constructor(
    @Inject("LOGIN_DATABASE") private readonly db: PrismaClient,
    @Inject("OUTBOX_CIPHER")
    private readonly cipher: ReturnType<typeof createOutboxCipher>,
  ) {}

  /** Queue an invitation: nothing is sent here and the token is never returned. */
  @Post()
  @HttpCode(202)
  @RequirePermission("users:manage")
  async issue(
    @Body() body: unknown,
    @Req() request: OrganizationRequest,
    @Headers("content-type") contentType: string | undefined,
    @Headers("origin") origin: string | undefined,
  ) {
    assertTrustedOrigin(origin);
    // Both come from the guard, never from the request body or raw parameters.
    const organizationId = request[REQUEST_ORGANIZATION];
    const invitedByAccountId = request[SESSION_ACCOUNT];
    if (!organizationId || !invitedByAccountId) throw new ForbiddenException();
    const { email, role } = readJsonObject(contentType, body);
    if (!isInvitable(email) || !isRole(role))
      throw new BadRequestException("Invalid request");
    try {
      await queueInvitation(this.db, this.cipher, {
        organizationId,
        email,
        role,
        invitedByAccountId,
      });
    } catch (error) {
      if (error instanceof NotAnAdministrator) throw new ForbiddenException();
      if (error instanceof InvitationConflict)
        throw new ConflictException(error.message);
      if (error instanceof InvitationLimitReached)
        throw new HttpException(error.message, HttpStatus.TOO_MANY_REQUESTS);
      throw error;
    }
    return { queued: true };
  }
}
