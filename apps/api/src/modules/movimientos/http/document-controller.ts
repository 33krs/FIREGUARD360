import {
  Controller,
  Get,
  Header,
  Inject,
  Logger,
  Param,
  Req,
  Res,
  ServiceUnavailableException,
  StreamableFile,
} from "@nestjs/common";
import type { PrismaClient } from "../../../generated/prisma/client";
import { RequirePermission } from "../../identidad";
import {
  AssetHistoryFailed,
  PersonSheetFailed,
  type AssetHistoryRenderer,
  type PersonSheetRenderer,
} from "../../reportes";
import {
  createAdmission,
  createKeyedAdmission,
} from "../../../common/concurrency-gate";
import { makeAssetHistory } from "../aplicacion/asset-history";
import { makePersonSheet } from "../aplicacion/person-sheet";
import {
  identifier,
  organization,
  refusal,
  type OrganizationRequest,
} from "./movement-controller";

export const PERSON_SHEET_RENDERER = "PERSON_SHEET_RENDERER";
export const ASSET_HISTORY_RENDERER = "ASSET_HISTORY_RENDERER";

/** Each document is built in a thread of its own, which takes memory. */
const DOCUMENTS_AT_ONCE = 3;
const RETRY_SECONDS = 5;

/** What is set on the answer here, so Express types are not required. */
interface Answer {
  setHeader(name: string, value: string): unknown;
}

/** The PDFs of what a person holds and of what happened to an asset. */
@Controller("api/v1/organizations/:organizationId")
export class DocumentController {
  private readonly making = createAdmission(DOCUMENTS_AT_ONCE);
  // One for each organization, so that none keeps the others waiting.
  private readonly makingFor = createKeyedAdmission(1);

  constructor(
    @Inject("LOGIN_DATABASE") private readonly db: PrismaClient,
    @Inject(PERSON_SHEET_RENDERER)
    private readonly sheets: PersonSheetRenderer,
    @Inject(ASSET_HISTORY_RENDERER)
    private readonly histories: AssetHistoryRenderer,
  ) {}

  /** What the person holds now, to be signed. */
  @Get("people/:personId/holdings/sheet")
  @RequirePermission("inventory:manage")
  @Header("Cache-Control", "no-store")
  async personSheet(
    @Param("personId") personIdentifier: string,
    @Req() request: OrganizationRequest,
    @Res({ passthrough: true }) response: Answer,
  ) {
    const organizationId = organization(request);
    const personId = identifier(personIdentifier);
    return this.answer(response, organizationId, "hoja-de-cargo.pdf", () =>
      makePersonSheet(this.db, this.sheets, organizationId, personId),
    );
  }

  /** The asset and everything recorded of it. */
  @Get("assets/:assetId/history")
  @RequirePermission("inventory:manage")
  @Header("Cache-Control", "no-store")
  async assetHistory(
    @Param("assetId") assetIdentifier: string,
    @Req() request: OrganizationRequest,
    @Res({ passthrough: true }) response: Answer,
  ) {
    const organizationId = organization(request);
    const assetId = identifier(assetIdentifier);
    return this.answer(
      response,
      organizationId,
      "historial-del-activo.pdf",
      () => makeAssetHistory(this.db, this.histories, organizationId, assetId),
    );
  }

  private async answer(
    response: Answer,
    organizationId: string,
    filename: string,
    make: () => Promise<Buffer>,
  ): Promise<StreamableFile> {
    const leaveOwn = this.makingFor.enter(organizationId);
    const leave = leaveOwn && this.making.enter();
    if (!leave) {
      leaveOwn?.();
      response.setHeader("Retry-After", String(RETRY_SECONDS));
      throw new ServiceUnavailableException(
        "A document is already being made; try again shortly",
      );
    }
    try {
      const document = await make();
      return new StreamableFile(document, {
        type: "application/pdf",
        disposition: `attachment; filename="${filename}"`,
        length: document.length,
      });
    } catch (error) {
      if (
        error instanceof PersonSheetFailed ||
        error instanceof AssetHistoryFailed
      ) {
        // The library's own words: nothing of what is printed is in them.
        Logger.error(
          `${error.message}: ${String(error.cause).slice(0, 200)}`,
          "DocumentController",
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
