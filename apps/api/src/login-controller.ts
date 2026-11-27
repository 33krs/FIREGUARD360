import {
  BadRequestException,
  Body,
  Controller,
  HttpCode,
  Headers,
  ForbiddenException,
  Inject,
  Post,
  Res,
  UnauthorizedException,
  UnsupportedMediaTypeException,
} from "@nestjs/common";
import type { PrismaClient } from "./generated/prisma/client";
import { loginHttp } from "./login-http";
import { isTrustedLoginOrigin } from "./login-origin";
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

/** Protected by the global guard; public exposure requires separate authorization. */
@Controller("api/v1/login")
export class LoginController {
  constructor(@Inject("LOGIN_DATABASE") private readonly db: PrismaClient) {}

  @Post()
  @HttpCode(200)
  async login(
    @Body() body: unknown,
    @Res({ passthrough: true }) response: CookieResponse,
    @Headers("content-type") contentType: string | undefined,
    @Headers("origin") origin: string | undefined,
  ) {
    if (!isTrustedLoginOrigin(origin, process.env)) {
      throw new ForbiddenException("Invalid request origin");
    }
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
    const token = await loginHttp(this.db, body.email, body.password);
    if (!token) throw new UnauthorizedException("Invalid credentials");
    response.cookie(SESSION_COOKIE, token, {
      ...SESSION_COOKIE_OPTIONS,
      maxAge: 90 * 24 * 60 * 60 * 1000,
    });
    return { authenticated: true };
  }
}
