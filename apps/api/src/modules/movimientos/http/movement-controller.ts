import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
  Get,
  Header,
  Headers,
  Inject,
  Logger,
  NotFoundException,
  Param,
  Post,
  Req,
  Res,
  ServiceUnavailableException,
  StreamableFile,
} from "@nestjs/common";
import type { PrismaClient } from "../../../generated/prisma/client";
import {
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
  PersonNotFound,
  PlaceNotFound,
} from "../../organizaciones";
import { PersonSheetFailed, type PersonSheetRenderer } from "../../reportes";
import {
  createAdmission,
  createKeyedAdmission,
} from "../../../common/concurrency-gate";
import {
  assertTrustedOrigin,
  readJsonObject,
} from "../../../common/json-request";
import { canonicalOrganizationId as canonicalUuid } from "../../../common/organization-scope";
import {
  InvalidMovement,
  listHoldings,
  listMovements,
  MovementRefused,
  OperationReused,
  recordMovement,
} from "../aplicacion/movements";
import { makePersonSheet } from "../aplicacion/person-sheet";

export const PERSON_SHEET_RENDERER = "PERSON_SHEET_RENDERER";

/** Each sheet is built in a thread of its own, which takes memory. */
const SHEETS_AT_ONCE = 3;
const RETRY_SECONDS = 5;

interface OrganizationRequest {
  [SESSION_ACCOUNT]?: string;
  [REQUEST_ORGANIZATION]?: string;
}

/** What is set on the answer here, so Express types are not required. */
interface Answer {
  status(code: number): unknown;
  setHeader(name: string, value: string): unknown;
}

function refusal(error: unknown): unknown {
  if (error instanceof NotAMovementRecorder) return new ForbiddenException();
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
    error instanceof NotContainable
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

/** What cannot be an identifier names nothing. */
function identifier(value: string): string {
  const id = canonicalUuid(value);
  if (!id) throw new NotFoundException();
  return id;
}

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
  async record(
    @Param("assetId") assetIdentifier: string,
    @Body() body: unknown,
    @Req() request: OrganizationRequest,
    @Headers("content-type") contentType: string | undefined,
    @Headers("origin") origin: string | undefined,
    @Res({ passthrough: true }) response: Answer,
  ) {
    assertTrustedOrigin(origin);
    const organizationId = organization(request);
    const actorAccountId = request[SESSION_ACCOUNT];
    if (!actorAccountId) throw new ForbiddenException();
    const assetId = identifier(assetIdentifier);
    const fields = readJsonObject(contentType, body);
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

@Controller("api/v1/organizations/:organizationId/people/:personId/holdings")
export class HoldingController {
  private readonly making = createAdmission(SHEETS_AT_ONCE);
  // One for each organization, so that none keeps the others waiting.
  private readonly makingFor = createKeyedAdmission(1);

  constructor(
    @Inject("LOGIN_DATABASE") private readonly db: PrismaClient,
    @Inject(PERSON_SHEET_RENDERER)
    private readonly renderer: PersonSheetRenderer,
  ) {}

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

  /** A PDF of what the person holds now, to be signed. */
  @Get("sheet")
  @RequirePermission("inventory:manage")
  @Header("Cache-Control", "no-store")
  async sheet(
    @Param("personId") personIdentifier: string,
    @Req() request: OrganizationRequest,
    @Res({ passthrough: true }) response: Answer,
  ) {
    const organizationId = organization(request);
    const personId = identifier(personIdentifier);
    const leaveOwn = this.makingFor.enter(organizationId);
    const leave = leaveOwn && this.making.enter();
    if (!leave) {
      leaveOwn?.();
      response.setHeader("Retry-After", String(RETRY_SECONDS));
      throw new ServiceUnavailableException(
        "A sheet is already being made; try again shortly",
      );
    }
    try {
      const document = await makePersonSheet(
        this.db,
        this.renderer,
        organizationId,
        personId,
      );
      return new StreamableFile(document, {
        type: "application/pdf",
        disposition: 'attachment; filename="hoja-de-cargo.pdf"',
        length: document.length,
      });
    } catch (error) {
      if (error instanceof PersonSheetFailed) {
        // The library's own words: nothing of the person is in them.
        Logger.error(
          `Person sheet failed: ${String(error.cause).slice(0, 200)}`,
          "HoldingController",
        );
        throw new ServiceUnavailableException();
      }
      throw refusal(error);
    } finally {
      leave();
      leaveOwn?.();
    }
  }
}
