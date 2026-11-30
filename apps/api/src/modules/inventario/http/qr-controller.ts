import {
  Controller,
  ForbiddenException,
  Get,
  Header,
  Inject,
  Logger,
  NotFoundException,
  Param,
  Req,
  ServiceUnavailableException,
} from "@nestjs/common";
import type { PrismaClient } from "../../../generated/prisma/client";
import { AuthenticatedRoute, SESSION_ACCOUNT } from "../../identidad";
import { AssetNotFound } from "../aplicacion/assets";
import { findAssetByQrToken } from "../aplicacion/qr-lookup";

interface AuthenticatedRequest {
  [SESSION_ACCOUNT]?: string;
}

/**
 * What tells one failure from another, for the log: the error's name, its code
 * and the database's. Only what reads as an identifier, because a message could
 * repeat the token.
 */
function failureKind(error: unknown): string {
  const failure = error as
    | {
        name?: unknown;
        code?: unknown;
        meta?: { driverAdapterError?: { cause?: { originalCode?: unknown } } };
      }
    | null
    | undefined;
  const parts = [
    failure?.name,
    failure?.code,
    failure?.meta?.driverAdapterError?.cause?.originalCode,
  ].filter(
    (part): part is string =>
      typeof part === "string" && /^[A-Za-z0-9_]{1,64}$/.test(part),
  );
  return parts.join(" ") || "unknown";
}

/** What scanning a QR asks. A label names no organization, so no path does. */
@Controller("api/v1/qr")
export class QrController {
  constructor(@Inject("LOGIN_DATABASE") private readonly db: PrismaClient) {}

  /** The lookup itself decides what the account may learn. */
  @Get(":token")
  @AuthenticatedRoute()
  // A replaced token stops working at once.
  @Header("Cache-Control", "no-store")
  async lookup(
    @Param("token") token: string,
    @Req() request: AuthenticatedRequest,
  ) {
    const accountId = request[SESSION_ACCOUNT];
    if (!accountId) throw new ForbiddenException();
    try {
      return await findAssetByQrToken(this.db, accountId, token);
    } catch (error) {
      if (error instanceof AssetNotFound) throw new NotFoundException();
      Logger.error(`QR lookup failed: ${failureKind(error)}`, "QrController");
      // Not 403, which would tell the client it is signed out.
      throw new ServiceUnavailableException();
    }
  }
}
