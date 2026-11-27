import {
  BadRequestException,
  ForbiddenException,
  UnsupportedMediaTypeException,
} from "@nestjs/common";
import { isTrustedLoginOrigin } from "./login-origin";

export function assertTrustedOrigin(origin: string | undefined): void {
  if (!isTrustedLoginOrigin(origin, process.env))
    throw new ForbiddenException();
}

export function readJsonObject(
  contentType: string | undefined,
  body: unknown,
): Record<string, unknown> {
  if (contentType?.split(";", 1)[0].trim().toLowerCase() !== "application/json")
    throw new UnsupportedMediaTypeException();
  if (!body || typeof body !== "object")
    throw new BadRequestException("Invalid request");
  return body as Record<string, unknown>;
}
