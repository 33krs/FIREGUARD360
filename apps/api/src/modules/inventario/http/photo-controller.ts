import {
  BadRequestException,
  ConflictException,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  Header,
  Headers,
  HttpCode,
  Inject,
  Logger,
  NotFoundException,
  Param,
  PayloadTooLargeException,
  Post,
  Req,
  ServiceUnavailableException,
  UnsupportedMediaTypeException,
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
import { assertTrustedOrigin } from "../../../common/json-request";
import { canonicalOrganizationId as canonicalUuid } from "../../../common/organization-scope";
import { AssetDecommissioned, AssetNotFound } from "../aplicacion/assets";
import {
  ImageProcessingFailed,
  PhotoStorageError,
  UnsupportedImage,
  type ImageCleaner,
  type PhotoStorage,
  type UnsupportedImageReason,
} from "../aplicacion/photo-ports";
import {
  addPhoto,
  chooseMainPhoto,
  listPhotos,
  PhotoLimitReached,
  PhotoNotFound,
  removePhoto,
} from "../aplicacion/photos";
import { PhotoUploadInterceptor, type UploadedPhoto } from "./photo-upload";

export const PHOTO_STORAGE = "PHOTO_STORAGE";
export const IMAGE_CLEANER = "IMAGE_CLEANER";

interface OrganizationRequest {
  [SESSION_ACCOUNT]?: string;
  [REQUEST_ORGANIZATION]?: string;
}

const CONTEXT = "PhotoController";

/** The most of a decoder's words that the log takes. */
const LOGGED_CAUSE = 200;

/** What was said of a failure, on one line. For the log, never an answer. */
function causeText(cause: unknown): string {
  const { message } = (cause ?? {}) as { message?: unknown };
  return typeof message === "string"
    ? message.replace(/[^\x20-\x7e]+/g, " ").slice(0, LOGGED_CAUSE)
    : "unknown";
}

/** An object no row names, to be looked for by hand. No message is repeated. */
function orphaned(key: string, error: unknown): void {
  const { reason, name } = (error ?? {}) as {
    reason?: unknown;
    name?: unknown;
  };
  Logger.error(
    `Photo object may be left in the storage: ${key} (${String(reason ?? name)})`,
    CONTEXT,
  );
}

function unsupported(reason: UnsupportedImageReason) {
  if (reason === "size")
    return new PayloadTooLargeException("The image is too large");
  if (reason === "type")
    return new UnsupportedMediaTypeException(
      "Only JPEG, PNG and WebP images are accepted",
    );
  return new BadRequestException("The image could not be read");
}

function refusal(error: unknown): unknown {
  if (error instanceof NotAnInventoryManager) return new ForbiddenException();
  if (error instanceof AssetNotFound || error instanceof PhotoNotFound)
    return new NotFoundException();
  if (
    error instanceof AssetDecommissioned ||
    error instanceof PhotoLimitReached
  )
    return new ConflictException(error.message);
  if (error instanceof UnsupportedImage) {
    // A fault of the server may hide behind words that name none.
    if (error.reason === "unreadable" && error.cause)
      Logger.warn(`Photo refused: ${causeText(error.cause)}`, CONTEXT);
    return unsupported(error.reason);
  }
  if (error instanceof ImageProcessingFailed) {
    Logger.error(`Photo processing failed: ${causeText(error.cause)}`, CONTEXT);
    return new ServiceUnavailableException();
  }
  if (error instanceof PhotoStorageError) {
    Logger.error(`Photo storage failed: ${error.reason}`, CONTEXT);
    return new ServiceUnavailableException();
  }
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

/** What cannot be an identifier names nothing. */
function identifier(value: string): string {
  const id = canonicalUuid(value);
  if (!id) throw new NotFoundException();
  return id;
}

/** The addresses in these answers show a photo to whoever has them. */
@Controller("api/v1/organizations/:organizationId/assets/:assetId/photos")
export class PhotoController {
  constructor(
    @Inject("LOGIN_DATABASE") private readonly db: PrismaClient,
    @Inject(PHOTO_STORAGE) private readonly storage: PhotoStorage,
    @Inject(IMAGE_CLEANER) private readonly cleaner: ImageCleaner,
  ) {}

  /** Oldest first, each with an address that works for five minutes. */
  @Get()
  @RequirePermission("read")
  @Header("Cache-Control", "no-store")
  async list(
    @Param("assetId") asset: string,
    @Req() request: OrganizationRequest,
  ) {
    const organizationId = organization(request);
    const assetId = identifier(asset);
    try {
      return {
        photos: await listPhotos(
          this.db,
          this.storage,
          organizationId,
          assetId,
        ),
      };
    } catch (error) {
      throw refusal(error);
    }
  }

  /** `multipart/form-data` with the file in the field `photo`, and no more. */
  @Post()
  @RequirePermission("inventory:manage")
  // It checks the origin, which every change needs, before reading the body.
  @UseInterceptors(PhotoUploadInterceptor)
  @Header("Cache-Control", "no-store")
  async add(
    @Param("assetId") asset: string,
    @UploadedFile() file: UploadedPhoto | undefined,
    @Req() request: OrganizationRequest,
  ) {
    const who = changer(request);
    const assetId = identifier(asset);
    if (!file) throw new BadRequestException("Invalid request");
    try {
      return {
        photo: await addPhoto(
          this.db,
          { storage: this.storage, cleaner: this.cleaner, orphaned },
          { ...who, assetId, file: file.buffer },
        ),
      };
    } catch (error) {
      throw refusal(error);
    }
  }

  /** It takes no body. */
  @Post(":photoId/main")
  @HttpCode(200)
  @RequirePermission("inventory:manage")
  @Header("Cache-Control", "no-store")
  async chooseMain(
    @Param("assetId") asset: string,
    @Param("photoId") photo: string,
    @Req() request: OrganizationRequest,
    @Headers("origin") origin: string | undefined,
  ) {
    assertTrustedOrigin(origin);
    const who = changer(request);
    const assetId = identifier(asset);
    const photoId = identifier(photo);
    try {
      return {
        photo: await chooseMainPhoto(this.db, this.storage, {
          ...who,
          assetId,
          photoId,
        }),
      };
    } catch (error) {
      throw refusal(error);
    }
  }

  /** It takes no body. */
  @Delete(":photoId")
  @HttpCode(200)
  @RequirePermission("inventory:manage")
  async remove(
    @Param("assetId") asset: string,
    @Param("photoId") photo: string,
    @Req() request: OrganizationRequest,
    @Headers("origin") origin: string | undefined,
  ) {
    assertTrustedOrigin(origin);
    const who = changer(request);
    const assetId = identifier(asset);
    const photoId = identifier(photo);
    try {
      await removePhoto(
        this.db,
        { storage: this.storage, orphaned },
        { ...who, assetId, photoId },
      );
    } catch (error) {
      throw refusal(error);
    }
    return { deleted: true };
  }
}
