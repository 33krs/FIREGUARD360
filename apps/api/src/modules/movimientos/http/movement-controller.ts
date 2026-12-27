import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
  Get,
  Header,
  Headers,
  HttpCode,
  Inject,
  NotFoundException,
  Param,
  Post,
  Req,
  Res,
} from "@nestjs/common";
import type { PrismaClient } from "../../../generated/prisma/client";
import {
  AppMayChange,
  isFromApp,
  REQUEST_ORGANIZATION,
  RequirePermission,
  SESSION_ACCOUNT,
} from "../../identidad";
import {
  AssetNotFound,
  ContainerNotFound,
  InvalidAsset,
  NotACart,
  NotContainable,
} from "../../inventario";
import {
  NotAMovementRecorder,
  NotAnAdministrator,
  PersonNotFound,
  PersonStillHolds,
  PersonStillLinked,
  PlaceNotFound,
} from "../../organizaciones";
import {
  assertTrustedOrigin,
  readJsonObject,
} from "../../../common/json-request";
import { keptResponse, KeptForReview } from "../../discrepancias";
import { canonicalOrganizationId as canonicalUuid } from "../../../common/organization-scope";
import {
  InvalidMovement,
  listHoldings,
  listMovements,
  listOfflineAssets,
  MovementRefused,
  OperationReused,
  recordMovement,
} from "../aplicacion/movements";
import { eraseHolder } from "../aplicacion/person-erasure";

export interface OrganizationRequest {
  [SESSION_ACCOUNT]?: string;
  [REQUEST_ORGANIZATION]?: string;
}

/** What is set on the answer here, so Express types are not required. */
interface Answer {
  status(code: number): unknown;
}

export function refusal(error: unknown): unknown {
  if (error instanceof KeptForReview) return keptResponse(error, refusal);
  if (
    error instanceof NotAMovementRecorder ||
    error instanceof NotAnAdministrator
  )
    return new ForbiddenException();
  if (error instanceof InvalidMovement || error instanceof InvalidAsset)
    return new BadRequestException("Invalid request");
  if (
    error instanceof AssetNotFound ||
    error instanceof PersonNotFound ||
    error instanceof PlaceNotFound ||
    error instanceof ContainerNotFound
  )
    return new NotFoundException();
  if (
    error instanceof MovementRefused ||
    error instanceof OperationReused ||
    error instanceof NotACart ||
    error instanceof NotContainable ||
    error instanceof PersonStillHolds ||
    error instanceof PersonStillLinked
  )
    return new ConflictException(error.message);
  return error;
}

/** From the guard, never from the raw parameters. */
export function organization(request: OrganizationRequest): string {
  const organizationId = request[REQUEST_ORGANIZATION];
  if (!organizationId) throw new ForbiddenException();
  return organizationId;
}

/** What cannot be an identifier names nothing. */
export function identifier(value: string): string {
  const id = canonicalUuid(value);
  if (!id) throw new NotFoundException();
  return id;
}

/** The app hands over and takes back; it moves nothing. */
const APP_KINDS: readonly unknown[] = ["assignment", "return"];

@Controller("api/v1/organizations/:organizationId/assets/:assetId/movements")
export class MovementController {
  constructor(@Inject("LOGIN_DATABASE") private readonly db: PrismaClient) {}

  /**
   * An assignment, a return or a transfer: `kind` says which, and `operationId`
   * makes a retry safe. Answers 201, or 200 with the movement already recorded
   * when it is a retry.
   */
  @Post()
  @RequirePermission("movement:record")
  @AppMayChange()
  async record(
    @Param("assetId") assetIdentifier: string,
    @Body() body: unknown,
    @Req() request: OrganizationRequest,
    @Headers("content-type") contentType: string | undefined,
    @Headers("origin") origin: string | undefined,
    @Res({ passthrough: true }) response: Answer,
    @Headers("authorization") authorization?: string,
  ) {
    const app = isFromApp(authorization);
    if (!app) assertTrustedOrigin(origin);
    const organizationId = organization(request);
    const actorAccountId = request[SESSION_ACCOUNT];
    if (!actorAccountId) throw new ForbiddenException();
    const assetId = identifier(assetIdentifier);
    const fields = readJsonObject(contentType, body);
    if (app && !APP_KINDS.includes(fields.kind))
      throw new ForbiddenException("The app does not record this movement");
    // Only the app records without signal, so only it says how long ago.
    if (!app && fields.secondsAgo !== undefined)
      throw new BadRequestException("Invalid request");
    try {
      const { movement, recorded } = await recordMovement(this.db, {
        organizationId,
        actorAccountId,
        assetId,
        fields,
      });
      if (!recorded) response.status(200);
      return { movement };
    } catch (error) {
      throw refusal(error);
    }
  }

  /** Who holds the asset and every movement it had, newest first. */
  @Get()
  @RequirePermission("read")
  // Who holds what changes at any moment.
  @Header("Cache-Control", "no-store")
  async list(
    @Param("assetId") assetIdentifier: string,
    @Req() request: OrganizationRequest,
  ) {
    const organizationId = organization(request);
    const assetId = identifier(assetIdentifier);
    try {
      return await listMovements(this.db, organizationId, assetId);
    } catch (error) {
      throw refusal(error);
    }
  }
}

@Controller("api/v1/organizations/:organizationId/offline/assets")
export class OfflineController {
  constructor(@Inject("LOGIN_DATABASE") private readonly db: PrismaClient) {}

  /**
   * Every asset with what the app needs to show it without signal. Each of
   * those is already answered, one asset at a time, to who may read.
   */
  @Get()
  @RequirePermission("read")
  // It carries the QR tokens, which can be replaced at any time.
  @Header("Cache-Control", "no-store")
  async list(@Req() request: OrganizationRequest) {
    return {
      assets: await listOfflineAssets(this.db, organization(request)),
    };
  }
}

@Controller("api/v1/organizations/:organizationId/people/:personId/holdings")
export class HoldingController {
  constructor(@Inject("LOGIN_DATABASE") private readonly db: PrismaClient) {}

  /** What the person holds now. */
  @Get()
  @RequirePermission("read")
  @Header("Cache-Control", "no-store")
  async list(
    @Param("personId") personIdentifier: string,
    @Req() request: OrganizationRequest,
  ) {
    const organizationId = organization(request);
    const personId = identifier(personIdentifier);
    try {
      return {
        holdings: await listHoldings(this.db, organizationId, personId),
      };
    } catch (error) {
      throw refusal(error);
    }
  }
}

@Controller("api/v1/organizations/:organizationId/people/:personId/erasure")
export class ErasureController {
  constructor(@Inject("LOGIN_DATABASE") private readonly db: PrismaClient) {}

  /** Erases the person's name and RUT, for good. */
  @Post()
  @HttpCode(200)
  @RequirePermission("users:manage")
  async erase(
    @Param("personId") personIdentifier: string,
    @Req() request: OrganizationRequest,
    @Headers("origin") origin: string | undefined,
  ) {
    assertTrustedOrigin(origin);
    const organizationId = organization(request);
    const actorAccountId = request[SESSION_ACCOUNT];
    if (!actorAccountId) throw new ForbiddenException();
    const personId = identifier(personIdentifier);
    try {
      return {
        person: await eraseHolder(this.db, {
          organizationId,
          personId,
          actorAccountId,
        }),
      };
    } catch (error) {
      throw refusal(error);
    }
  }
}
