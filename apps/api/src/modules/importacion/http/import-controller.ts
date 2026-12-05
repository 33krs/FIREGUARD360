import {
  BadRequestException,
  ConflictException,
  Controller,
  ForbiddenException,
  Get,
  Header,
  HttpCode,
  Inject,
  Post,
  Req,
  StreamableFile,
  UploadedFile,
  UseInterceptors,
} from "@nestjs/common";
import type { PrismaClient } from "../../../generated/prisma/client";
import {
  REQUEST_ORGANIZATION,
  RequirePermission,
  SESSION_ACCOUNT,
} from "../../identidad";
import { NotAnInventoryManager } from "../../organizaciones";
import {
  importAssets,
  ImportRefused,
  reviewImport,
} from "../aplicacion/import-assets";
import type { Workbooks } from "../aplicacion/ports";
import { FileRefused } from "../dominio/sheet";
import { ImportUploadInterceptor, type UploadedSheet } from "./import-upload";

export const WORKBOOKS = "WORKBOOKS";

const XLSX =
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

interface ImportRequest {
  [REQUEST_ORGANIZATION]?: string;
  [SESSION_ACCOUNT]?: string;
}

/** Who asks and for which organization: from the guard, never from the body. */
function asker(request: ImportRequest) {
  const organizationId = request[REQUEST_ORGANIZATION];
  const actorAccountId = request[SESSION_ACCOUNT];
  if (!organizationId || !actorAccountId) throw new ForbiddenException();
  return { organizationId, actorAccountId };
}

function refusal(error: unknown): unknown {
  if (error instanceof FileRefused) {
    const { message, reason, columns } = error;
    return new BadRequestException({
      message,
      reason,
      ...(columns && { columns }),
    });
  }
  if (error instanceof ImportRefused)
    return new ConflictException({
      message: error.message,
      errors: error.errors,
    });
  if (error instanceof NotAnInventoryManager) return new ForbiddenException();
  return error;
}

@Controller("api/v1/organizations/:organizationId/imports")
export class ImportController {
  constructor(
    @Inject("LOGIN_DATABASE") private readonly db: PrismaClient,
    @Inject(WORKBOOKS) private readonly workbooks: Workbooks,
  ) {}

  @Get("template")
  @RequirePermission("inventory:manage")
  @Header("Cache-Control", "no-store")
  async template() {
    const file = await this.workbooks.template();
    return new StreamableFile(file, {
      type: XLSX,
      disposition: 'attachment; filename="plantilla-inventario.xlsx"',
      length: file.length,
    });
  }

  /** A POST for its file; nothing is written. */
  @Post("review")
  @HttpCode(200)
  @RequirePermission("inventory:manage")
  @UseInterceptors(ImportUploadInterceptor)
  async review(
    @UploadedFile() file: UploadedSheet | undefined,
    @Req() request: ImportRequest,
  ) {
    const { organizationId } = asker(request);
    return this.withRows(file, (rows) =>
      reviewImport(this.db, { organizationId, rows }),
    );
  }

  @Post()
  @RequirePermission("inventory:manage")
  @UseInterceptors(ImportUploadInterceptor)
  async create(
    @UploadedFile() file: UploadedSheet | undefined,
    @Req() request: ImportRequest,
  ) {
    const who = asker(request);
    return this.withRows(file, async (rows) => ({
      summary: await importAssets(this.db, { ...who, rows }),
    }));
  }

  /** Read the file and answer with what is done with its rows. */
  private async withRows<Result>(
    file: UploadedSheet | undefined,
    work: (rows: Awaited<ReturnType<Workbooks["read"]>>) => Promise<Result>,
  ): Promise<Result> {
    if (!file) throw new BadRequestException("Invalid request");
    try {
      return await work(await this.workbooks.read(file.buffer));
    } catch (error) {
      throw refusal(error);
    }
  }
}
