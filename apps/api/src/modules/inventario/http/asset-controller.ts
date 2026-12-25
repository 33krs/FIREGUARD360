import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  Header,
  Headers,
  HttpCode,
  Inject,
  NotFoundException,
  Param,
  Patch,
  Post,
  Query,
  Req,
} from "@nestjs/common";
import type { PrismaClient } from "../../../generated/prisma/client";
import {
  REQUEST_ORGANIZATION,
  RequirePermission,
  SESSION_ACCOUNT,
} from "../../identidad";
import { NotAnInventoryManager, PlaceNotFound } from "../../organizaciones";
import {
  assertTrustedOrigin,
  readJsonObject,
} from "../../../common/json-request";
import { canonicalOrganizationId as canonicalUuid } from "../../../common/organization-scope";
import {
  AssetAssigned,
  AssetCodeTaken,
  AssetDecommissioned,
  AssetHasMovements,
  AssetHasOpenWorkOrder,
  AssetHasInspections,
  AssetHasWorkOrders,
  AssetNotFound,
  CartHasContents,
  ContainerNotFound,
  createAsset,
  decommissionAsset,
  deleteAsset,
  InvalidAsset,
  listAssets,
  NotACart,
  NotContainable,
  readAsset,
  regenerateQrToken,
  updateAsset,
} from "../aplicacion/assets";
import { CategoryNotFound } from "../aplicacion/categories";

interface OrganizationRequest {
  [SESSION_ACCOUNT]?: string;
  [REQUEST_ORGANIZATION]?: string;
}

function refusal(error: unknown): unknown {
  if (error instanceof NotAnInventoryManager) return new ForbiddenException();
  if (error instanceof InvalidAsset)
    return new BadRequestException("Invalid request");
  if (
    error instanceof AssetNotFound ||
    error instanceof CategoryNotFound ||
    error instanceof PlaceNotFound ||
    error instanceof ContainerNotFound
  )
    return new NotFoundException();
  if (
    error instanceof AssetCodeTaken ||
    error instanceof AssetDecommissioned ||
    error instanceof NotACart ||
    error instanceof NotContainable ||
    error instanceof CartHasContents ||
    error instanceof AssetAssigned ||
    error instanceof AssetHasMovements ||
    error instanceof AssetHasWorkOrders ||
    error instanceof AssetHasInspections ||
    error instanceof AssetHasOpenWorkOrder
  )
    return new ConflictException(error.message);
  return error;
}

/** From the guard, never from the raw parameters. */
function organization(request: OrganizationRequest): string {
  const organizationId = request[REQUEST_ORGANIZATION];
  if (!organizationId) throw new ForbiddenException();
  return organizationId;
}

/** Both come from the guard, never from the request body or raw parameters. */
function changer(request: OrganizationRequest) {
  const organizationId = organization(request);
  const actorAccountId = request[SESSION_ACCOUNT];
  if (!actorAccountId) throw new ForbiddenException();
  return { organizationId, actorAccountId };
}

/** What cannot be an identifier names no asset. */
function assetIdentifier(value: string): string {
  const assetId = canonicalUuid(value);
  if (!assetId) throw new NotFoundException();
  return assetId;
}

@Controller("api/v1/organizations/:organizationId/assets")
export class AssetController {
  constructor(@Inject("LOGIN_DATABASE") private readonly db: PrismaClient) {}

  /**
   * A page, newest first: `q`, `categoryId`, `placeId`, `containerId`, `state`,
   * `acquiredFrom`, `acquiredTo`, `expiresFrom`, `expiresTo` and `cursor`.
   */
  @Get()
  @RequirePermission("read")
  async list(
    @Req() request: OrganizationRequest,
    @Query() query: Record<string, unknown>,
  ) {
    try {
      return await listAssets(this.db, organization(request), query);
    } catch (error) {
      throw refusal(error);
    }
  }

  @Get(":assetId")
  @RequirePermission("read")
  // The answer carries the QR token, which can be replaced at any time.
  @Header("Cache-Control", "no-store")
  async read(
    @Param("assetId") identifier: string,
    @Req() request: OrganizationRequest,
  ) {
    const organizationId = organization(request);
    const assetId = assetIdentifier(identifier);
    try {
      return { asset: await readAsset(this.db, organizationId, assetId) };
    } catch (error) {
      throw refusal(error);
    }
  }

  @Post()
  @RequirePermission("inventory:manage")
  async create(
    @Body() body: unknown,
    @Req() request: OrganizationRequest,
    @Headers("content-type") contentType: string | undefined,
    @Headers("origin") origin: string | undefined,
  ) {
    assertTrustedOrigin(origin);
    const who = changer(request);
    const fields = readJsonObject(contentType, body);
    try {
      return { asset: await createAsset(this.db, { ...who, fields }) };
    } catch (error) {
      throw refusal(error);
    }
  }

  /**
   * Only the fields sent change; null empties an optional one. Where the asset
   * is, a place or a cart, is not one of them: a transfer moves it.
   */
  @Patch(":assetId")
  @HttpCode(200)
  @RequirePermission("inventory:manage")
  async update(
    @Param("assetId") identifier: string,
    @Body() body: unknown,
    @Req() request: OrganizationRequest,
    @Headers("content-type") contentType: string | undefined,
    @Headers("origin") origin: string | undefined,
  ) {
    assertTrustedOrigin(origin);
    const who = changer(request);
    const assetId = assetIdentifier(identifier);
    const fields = readJsonObject(contentType, body);
    try {
      return {
        asset: await updateAsset(this.db, { ...who, assetId, fields }),
      };
    } catch (error) {
      throw refusal(error);
    }
  }

  /** For good: the day (`decommissionedOn`) and the reason (`decommissionReason`). */
  @Post(":assetId/decommission")
  @HttpCode(200)
  @RequirePermission("inventory:manage")
  async decommission(
    @Param("assetId") identifier: string,
    @Body() body: unknown,
    @Req() request: OrganizationRequest,
    @Headers("content-type") contentType: string | undefined,
    @Headers("origin") origin: string | undefined,
  ) {
    assertTrustedOrigin(origin);
    const who = changer(request);
    const assetId = assetIdentifier(identifier);
    const fields = readJsonObject(contentType, body);
    try {
      return {
        asset: await decommissionAsset(this.db, { ...who, assetId, fields }),
      };
    } catch (error) {
      throw refusal(error);
    }
  }

  /** For an asset registered by mistake. It takes no body. */
  @Delete(":assetId")
  @HttpCode(200)
  @RequirePermission("inventory:manage")
  async remove(
    @Param("assetId") identifier: string,
    @Req() request: OrganizationRequest,
    @Headers("origin") origin: string | undefined,
  ) {
    assertTrustedOrigin(origin);
    const who = changer(request);
    const assetId = assetIdentifier(identifier);
    try {
      await deleteAsset(this.db, { ...who, assetId });
    } catch (error) {
      throw refusal(error);
    }
    return { deleted: true };
  }

  /** For a label lost or damaged. It takes no body. */
  @Post(":assetId/qr")
  @HttpCode(200)
  @RequirePermission("inventory:manage")
  @Header("Cache-Control", "no-store")
  async regenerateQr(
    @Param("assetId") identifier: string,
    @Req() request: OrganizationRequest,
    @Headers("origin") origin: string | undefined,
  ) {
    assertTrustedOrigin(origin);
    const who = changer(request);
    const assetId = assetIdentifier(identifier);
    try {
      return {
        asset: await regenerateQrToken(this.db, { ...who, assetId }),
      };
    } catch (error) {
      throw refusal(error);
    }
  }
}
