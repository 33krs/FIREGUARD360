// Taking in one file by multipart/form-data. A multipart form is something
// another site's page can send without asking, so the origin is checked before
// the body is read, as are the type and how many uploads are already inside.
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
import { createAdmission, createKeyedAdmission } from "./concurrency-gate";
import { assertTrustedOrigin } from "./json-request";

/** What is read of the file multer keeps in memory, whose types are not here. */
export interface UploadedBuffer {
  buffer: Buffer;
}

export interface UploadRules {
  /** The only field of the form, which has the file. */
  field: string;
  maxBytes: number;
  /**
   * How many uploads of this kind the process takes in at once: past this, one
   * is refused before its body is read.
   */
  atOnce: number;
  /**
   * And how many of those places one account holds: a slow upload keeps its
   * place for as long as the request is open, so one member must not take them
   * all.
   */
  perAccount: number;
  messages: { tooLarge: string; ownBusy: string; busy: string };
  /** The account of the request, as the access guard left it. */
  account(request: object): string | undefined;
}

const RETRY_AFTER_SECONDS = 5;

interface IncomingUpload {
  headers: { origin?: string; "content-type"?: string };
  destroyed: boolean;
  /** Whether the whole message arrived. */
  complete: boolean;
}

interface OutgoingAnswer {
  setHeader(name: string, value: number): unknown;
}

/**
 * The interceptor of one kind of upload, with places of its own: one file in
 * the field named, kept in memory, and nothing else. A place is held until the
 * handler is done, not only until the client leaves, because the file stays in
 * memory until then.
 */
export function createUploadInterceptor(
  rules: UploadRules,
): new () => NestInterceptor {
  const uploads = createAdmission(rules.atOnce);
  const accountUploads = createKeyedAdmission(rules.perAccount);
  const SingleFile = FileInterceptor(rules.field, {
    limits: { fileSize: rules.maxBytes, files: 1, fields: 0, parts: 1 },
  });

  /** What multer refused, in the words of the other routes. */
  function uploadRefusal(error: unknown, request: IncomingUpload): unknown {
    // A client that left halfway is not a fault of the server, and gets no
    // answer.
    if (request.destroyed && !request.complete)
      return new BadRequestException("Invalid request");
    if (error instanceof PayloadTooLargeException)
      return new PayloadTooLargeException(rules.messages.tooLarge);
    // Its message would repeat the field names the client sent.
    if (error instanceof BadRequestException)
      return new BadRequestException("Invalid request");
    return error;
  }

  @Injectable()
  class UploadInterceptor implements NestInterceptor {
    private readonly multipart = new SingleFile();

    async intercept(context: ExecutionContext, next: CallHandler) {
      const http = context.switchToHttp();
      const request = http.getRequest<IncomingUpload>();
      assertTrustedOrigin(request.headers.origin);
      const type = request.headers["content-type"]?.split(";", 1)[0].trim();
      if (type?.toLowerCase() !== "multipart/form-data")
        throw new UnsupportedMediaTypeException();
      // A request cut before this would never end, and would keep its place.
      if (request.destroyed) throw new BadRequestException("Invalid request");
      const account = rules.account(request);
      if (!account) throw new ForbiddenException();
      const retryLater = () =>
        http
          .getResponse<OutgoingAnswer>()
          .setHeader("Retry-After", RETRY_AFTER_SECONDS);
      const leaveOwn = accountUploads.enter(account);
      if (!leaveOwn) {
        retryLater();
        throw new HttpException(
          rules.messages.ownBusy,
          HttpStatus.TOO_MANY_REQUESTS,
        );
      }
      const leaveAll = uploads.enter();
      if (!leaveAll) {
        leaveOwn();
        retryLater();
        throw new ServiceUnavailableException(rules.messages.busy);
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
  return UploadInterceptor;
}
