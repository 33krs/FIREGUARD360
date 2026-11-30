import {
  Controller,
  ForbiddenException,
  Get,
  Header,
  Inject,
  Req,
} from "@nestjs/common";
import type { PrismaClient } from "../../../generated/prisma/client";
import { AuthenticatedRoute, SESSION_ACCOUNT } from "../../identidad";
import { readSession } from "../aplicacion/session";

interface AuthenticatedRequest {
  [SESSION_ACCOUNT]?: string;
}

/** Here, and not in identidad, because it answers with organizations. */
@Controller("api/v1/session")
export class SessionController {
  constructor(@Inject("LOGIN_DATABASE") private readonly db: PrismaClient) {}

  /** Who is signed in and where; it needs no permission in any organization. */
  @Get()
  @AuthenticatedRoute()
  @Header("Cache-Control", "no-store")
  session(@Req() request: AuthenticatedRequest) {
    const accountId = request[SESSION_ACCOUNT];
    if (!accountId) throw new ForbiddenException();
    return readSession(this.db, accountId);
  }
}
