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
      Logger.error("QR lookup failed", "QrController");
      // Not 403, which would tell the client it is signed out.
      throw new ServiceUnavailableException();
    }
  }
}
