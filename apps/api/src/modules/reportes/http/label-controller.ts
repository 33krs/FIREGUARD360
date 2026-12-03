import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
  Header,
  Headers,
  HttpCode,
  Inject,
  Logger,
  NotFoundException,
  Post,
  Req,
  Res,
  ServiceUnavailableException,
  StreamableFile,
} from "@nestjs/common";
import type { PrismaClient } from "../../../generated/prisma/client";
import { REQUEST_ORGANIZATION, RequirePermission } from "../../identidad";
import { AssetDecommissioned, AssetNotFound } from "../../inventario";
import { PlaceNotFound } from "../../organizaciones";
import { createAdmission } from "../../../common/concurrency-gate";
import {
  assertTrustedOrigin,
  readJsonObject,
} from "../../../common/json-request";
import {
  LabelSheetFailed,
  type LabelRenderer,
} from "../aplicacion/label-ports";
import {
  InvalidLabelRequest,
  makeLabelSheet,
  NothingToLabel,
  readLabelRequest,
  TooManyLabels,
} from "../aplicacion/labels";

export const LABEL_RENDERER = "LABEL_RENDERER";
export const PUBLIC_ADDRESS = "PUBLIC_ADDRESS";

/** A large document takes seconds and hundreds of megabytes. */
const AT_ONCE = 1;
const RETRY_SECONDS = 5;

interface OrganizationRequest {
  [REQUEST_ORGANIZATION]?: string;
}

/** The one Express method used here, so Express types are not required. */
interface ResponseHeaders {
  setHeader(name: string, value: string): unknown;
}

/** What was said of a failure, on one line and without any token. */
function causeText(cause: unknown): string {
  const { message } = (cause ?? {}) as { message?: unknown };
  return typeof message === "string"
    ? message
        .replace(/\/q\/[^\s]+/g, "/q/…")
        .replace(/\s+/g, " ")
        .slice(0, 200)
    : "unknown";
}

function refusal(error: unknown): unknown {
  if (error instanceof InvalidLabelRequest)
    return new BadRequestException("Invalid request");
  if (error instanceof AssetNotFound || error instanceof PlaceNotFound)
    return new NotFoundException();
  if (error instanceof AssetDecommissioned)
    return new ConflictException(error.message);
  if (error instanceof NothingToLabel)
    return new ConflictException("There are no assets to label");
  if (error instanceof TooManyLabels)
    return new ConflictException("A sheet can hold at most 500 labels");
  if (error instanceof LabelSheetFailed) {
    Logger.error(
      `Label sheet failed: ${causeText(error.cause)}`,
      "LabelController",
    );
    return new ServiceUnavailableException();
  }
  return error;
}

@Controller("api/v1/organizations/:organizationId/labels")
export class LabelController {
  private readonly making = createAdmission(AT_ONCE);

  constructor(
    @Inject("LOGIN_DATABASE") private readonly db: PrismaClient,
    @Inject(LABEL_RENDERER) private readonly renderer: LabelRenderer,
    @Inject(PUBLIC_ADDRESS) private readonly publicUrl: string,
  ) {}

  /** A POST: what it answers carries the QR tokens of what was asked for. */
  @Post()
  @HttpCode(200)
  @RequirePermission("inventory:manage")
  @Header("Cache-Control", "no-store")
  async create(
    @Body() body: unknown,
    @Req() request: OrganizationRequest,
    @Headers("content-type") contentType: string | undefined,
    @Headers("origin") origin: string | undefined,
    @Res({ passthrough: true }) response: ResponseHeaders,
  ) {
    assertTrustedOrigin(origin);
    // From the guard, never from the body or the raw parameters.
    const organizationId = request[REQUEST_ORGANIZATION];
    if (!organizationId) throw new ForbiddenException();
    const fields = readJsonObject(contentType, body);
    let leave: (() => void) | null = null;
    try {
      const wanted = readLabelRequest(fields);
      leave = this.making.enter();
      if (!leave) {
        response.setHeader("Retry-After", String(RETRY_SECONDS));
        throw new ServiceUnavailableException(
          "A label sheet is already being made; try again shortly",
        );
      }
      const document = await makeLabelSheet(
        this.db,
        this.renderer,
        this.publicUrl,
        organizationId,
        wanted,
      );
      return new StreamableFile(document, {
        type: "application/pdf",
        disposition: 'attachment; filename="etiquetas.pdf"',
        length: document.length,
      });
    } catch (error) {
      throw refusal(error);
    } finally {
      leave?.();
    }
  }
}
