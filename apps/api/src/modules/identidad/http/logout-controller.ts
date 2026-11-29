import {
  Controller,
  ForbiddenException,
  Headers,
  HttpCode,
  Inject,
  Post,
  Res,
} from "@nestjs/common";
import type { PrismaClient } from "../../../generated/prisma/client";
import { AuthenticatedRoute } from "./access";
import { isTrustedLoginOrigin } from "../../../common/login-origin";
import {
  readSessionToken,
  SESSION_COOKIE,
  SESSION_COOKIE_OPTIONS,
} from "./session-cookie";
import { revokeSession } from "../aplicacion/session-service";

interface CookieResponse {
  clearCookie(name: string, options: typeof SESSION_COOKIE_OPTIONS): unknown;
}

@Controller("api/v1/logout")
export class LogoutController {
  constructor(@Inject("LOGIN_DATABASE") private readonly db: PrismaClient) {}

  /** End the session of this request; other sessions of the account stay. */
  @Post()
  @HttpCode(200)
  @AuthenticatedRoute()
  async logout(
    @Headers("cookie") cookie: string | undefined,
    @Headers("origin") origin: string | undefined,
    @Res({ passthrough: true }) response: CookieResponse,
  ) {
    if (!isTrustedLoginOrigin(origin, process.env)) {
      throw new ForbiddenException("Invalid request origin");
    }
    const token = readSessionToken(cookie);
    if (token === null) throw new ForbiddenException();
    await revokeSession(this.db, token);
    response.clearCookie(SESSION_COOKIE, SESSION_COOKIE_OPTIONS);
    return { authenticated: false };
  }
}
