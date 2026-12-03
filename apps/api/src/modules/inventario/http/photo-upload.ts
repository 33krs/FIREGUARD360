import {
  BadRequestException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Injectable,
  PayloadTooLargeException,
  ServiceUnavailableException,
  UnsupportedMediaTypeException,
  type CallHandler,
  type ExecutionContext,
  type NestInterceptor,
} from "@nestjs/common";
// From its own file: the package's index also exports the Express adapter,
// whose types need declarations of `express` that are not installed.
import { FileInterceptor } from "@nestjs/platform-express/multer/interceptors/file.interceptor.js";
import { finalize } from "rxjs";
import {
  createAdmission,
  createKeyedAdmission,
} from "../../../common/concurrency-gate";
import { assertTrustedOrigin } from "../../../common/json-request";
import { SESSION_ACCOUNT } from "../../identidad";
import { MAX_PHOTO_BYTES } from "../dominio/photo";

/** What is read of the file multer keeps in memory, whose types are not here. */
export interface UploadedPhoto {
  buffer: Buffer;
}

/**
 * How many uploads the process takes in at once. Each holds up to 10 MB and
 * only two are decoded at a time, so the rest wait holding theirs: past this,
 * one is refused before its body is read.
 */
export const MAX_UPLOADS_AT_ONCE = 8;
/**
 * And how many of those places one account holds: a slow upload keeps its place
 * for as long as the request is open, so one member must not take them all.
 */
export const MAX_UPLOADS_PER_ACCOUNT = 3;
const RETRY_AFTER_SECONDS = 5;
const uploads = createAdmission(MAX_UPLOADS_AT_ONCE);
const accountUploads = createKeyedAdmission(MAX_UPLOADS_PER_ACCOUNT);

/** One file in the field `photo`, kept in memory, and nothing else. */
const SinglePhoto = FileInterceptor("photo", {
  limits: { fileSize: MAX_PHOTO_BYTES, files: 1, fields: 0, parts: 1 },
});

interface IncomingUpload {
  headers: { origin?: string; "content-type"?: string };
  /** Set by the access guard, which runs first. */
  [SESSION_ACCOUNT]?: string;
  destroyed: boolean;
  /** Whether the whole message arrived. */
  complete: boolean;
}

interface OutgoingAnswer {
  setHeader(name: string, value: number): unknown;
}

/** What multer refused, in the words of the other routes. */
function uploadRefusal(error: unknown, request: IncomingUpload): unknown {
  // A client that left halfway is not a fault of the server, and gets no answer.
  if (request.destroyed && !request.complete)
    return new BadRequestException("Invalid request");
  if (error instanceof PayloadTooLargeException)
    return new PayloadTooLargeException("The file is larger than 10 MB");
  // Its message would repeat the field names the client sent.
  if (error instanceof BadRequestException)
    return new BadRequestException("Invalid request");
  return error;
}

/**
 * Take in the upload of a photo. A multipart form is something another site's
 * page can send without asking, so the origin is checked here, before the body
 * is read, as are the type and how many uploads are already inside. The place
 * is held until the handler is done, not only until the client leaves, because
 * the file stays in memory until then.
 */
@Injectable()
export class PhotoUploadInterceptor implements NestInterceptor {
  private readonly multipart = new SinglePhoto();

  async intercept(context: ExecutionContext, next: CallHandler) {
    const http = context.switchToHttp();
    const request = http.getRequest<IncomingUpload>();
    assertTrustedOrigin(request.headers.origin);
    const type = request.headers["content-type"]?.split(";", 1)[0].trim();
    if (type?.toLowerCase() !== "multipart/form-data")
      throw new UnsupportedMediaTypeException();
    // A request cut before this would never end, and would keep its place.
    if (request.destroyed) throw new BadRequestException("Invalid request");
    const account = request[SESSION_ACCOUNT];
    if (!account) throw new ForbiddenException();
    const retryLater = () =>
      http
        .getResponse<OutgoingAnswer>()
        .setHeader("Retry-After", RETRY_AFTER_SECONDS);
    const leaveOwn = accountUploads.enter(account);
    if (!leaveOwn) {
      retryLater();
      throw new HttpException(
        "Too many of your photos are being uploaded; try again shortly",
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    const leaveAll = uploads.enter();
    if (!leaveAll) {
      leaveOwn();
      retryLater();
      throw new ServiceUnavailableException(
        "Too many photos are being uploaded; try again shortly",
      );
    }
    const leave = () => {
      leaveAll();
      leaveOwn();
    };
    try {
      const handled = await this.multipart.intercept(context, next);
      return handled.pipe(finalize(leave));
    } catch (error) {
      // Only receiving fails here: the handler has not run yet.
      leave();
      throw uploadRefusal(error, request);
    }
  }
}
