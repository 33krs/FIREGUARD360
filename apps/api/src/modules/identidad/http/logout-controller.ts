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
import { AppMayChange, AuthenticatedRoute } from "./access";
import { readBearerToken } from "./bearer-token";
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
  @AppMayChange()
  async logout(
    @Headers("cookie") cookie: string | undefined,
    @Headers("authorization") authorization: string | undefined,
    @Headers("origin") origin: string | undefined,
    @Res({ passthrough: true }) response: CookieResponse,
  ) {
    // This route requires a session, so a token that got here is the one the
    // guard accepted. No browser sends one on its own: no origin to check.
    const bearer = readBearerToken(authorization);
    if (bearer === null && !isTrustedLoginOrigin(origin, process.env)) {
      throw new ForbiddenException("Invalid request origin");
    }
    const token = bearer ?? readSessionToken(cookie);
    if (token === null) throw new ForbiddenException();
    await revokeSession(this.db, token);
    if (bearer === null)
      response.clearCookie(SESSION_COOKIE, SESSION_COOKIE_OPTIONS);
    return { authenticated: false };
  }
}
