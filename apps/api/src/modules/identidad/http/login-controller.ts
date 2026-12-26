import {
  BadRequestException,
  Body,
  Controller,
  HttpCode,
  Header,
  Headers,
  ForbiddenException,
  Inject,
  Post,
  Res,
  UnauthorizedException,
  UnsupportedMediaTypeException,
  UseGuards,
} from "@nestjs/common";
import { Throttle, ThrottlerGuard } from "@nestjs/throttler";
import type { PrismaClient } from "../../../generated/prisma/client";
import { PublicRoute } from "./access";
import { loginHttp } from "./login-http";
import { isTrustedLoginOrigin } from "../../../common/login-origin";
import { SESSION_COOKIE, SESSION_COOKIE_OPTIONS } from "./session-cookie";

interface CookieResponse {
  cookie(
    name: string,
    value: string,
    options: {
      httpOnly: boolean;
      secure: boolean;
      sameSite: "lax";
      path: string;
      maxAge: number;
    },
  ): unknown;
}

/** Both ways of signing in share the attempts of a client address. */
const LIMIT = {
  default: {
    limit: 10,
    ttl: 60_000,
    generateKey: (_context: unknown, address: string) => `login:${address}`,
  },
};

/** The email and password of a JSON body. */
function readCredentials(body: unknown, contentType: string | undefined) {
  if (
    contentType?.split(";", 1)[0].trim().toLowerCase() !== "application/json"
  ) {
    throw new UnsupportedMediaTypeException(
      "Content type must be application/json",
    );
  }
  if (
    !body ||
    typeof body !== "object" ||
    !("email" in body) ||
    !("password" in body) ||
    typeof body.email !== "string" ||
    typeof body.password !== "string"
  ) {
    throw new BadRequestException("Invalid request");
  }
  return { email: body.email, password: body.password };
}

/** Public: requests are limited per client address before credentials are checked. */
@Controller("api/v1/login")
export class LoginController {
  constructor(@Inject("LOGIN_DATABASE") private readonly db: PrismaClient) {}

  @Post()
  @HttpCode(200)
  @PublicRoute()
  @UseGuards(ThrottlerGuard)
  @Throttle(LIMIT)
  async login(
    @Body() body: unknown,
    @Res({ passthrough: true }) response: CookieResponse,
    @Headers("content-type") contentType: string | undefined,
    @Headers("origin") origin: string | undefined,
  ) {
    if (!isTrustedLoginOrigin(origin, process.env)) {
      throw new ForbiddenException("Invalid request origin");
    }
    const token = await this.signIn(body, contentType);
    response.cookie(SESSION_COOKIE, token, {
      ...SESSION_COOKIE_OPTIONS,
      maxAge: 90 * 24 * 60 * 60 * 1000,
    });
    return { authenticated: true };
  }

  /**
   * For the app: the same sign-in, answering with the session token. There is no
   * origin to check: it sets no cookie, and no other site can read the answer.
   */
  @Post("token")
  @HttpCode(200)
  @PublicRoute()
  @UseGuards(ThrottlerGuard)
  @Throttle(LIMIT)
  @Header("Cache-Control", "no-store")
  async token(
    @Body() body: unknown,
    @Headers("content-type") contentType: string | undefined,
  ) {
    return { token: await this.signIn(body, contentType, true) };
  }

  private async signIn(
    body: unknown,
    contentType: string | undefined,
    forApp = false,
  ) {
    const { email, password } = readCredentials(body, contentType);
    const token = await loginHttp(this.db, email, password, forApp);
    if (!token) throw new UnauthorizedException("Invalid credentials");
    return token;
  }
}
