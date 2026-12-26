import { HttpException, HttpStatus } from "@nestjs/common";
import type { PrismaClient } from "../../../generated/prisma/client";
import { login } from "../aplicacion/login-service";

/** HTTP adapter only; no public route is registered here. */
export async function loginHttp(
  db: PrismaClient,
  email: string,
  password: string,
  forApp = false,
): Promise<string | null> {
  const result = await login(db, email, password, forApp);
  if (result === "rate_limited") {
    throw new HttpException("Too many requests", HttpStatus.TOO_MANY_REQUESTS);
  }
  return result;
}
