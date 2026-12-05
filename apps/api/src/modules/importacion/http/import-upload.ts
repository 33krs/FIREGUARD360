import {
  createUploadInterceptor,
  type UploadedBuffer,
} from "../../../common/file-upload";
import { SESSION_ACCOUNT } from "../../identidad";
import { MAX_FILE_BYTES } from "../dominio/sheet";

export type UploadedSheet = UploadedBuffer;

/**
 * Each file is read in a process of its own that may take hundreds of
 * megabytes, so only two are taken in at once, and one of each account.
 */
export const MAX_IMPORTS_AT_ONCE = 2;
export const MAX_IMPORTS_PER_ACCOUNT = 1;

/** Take in the file of an import: one file in the field `file`. */
export const ImportUploadInterceptor = createUploadInterceptor({
  field: "file",
  maxBytes: MAX_FILE_BYTES,
  atOnce: MAX_IMPORTS_AT_ONCE,
  perAccount: MAX_IMPORTS_PER_ACCOUNT,
  messages: {
    tooLarge: "The file is larger than 2 MB",
    ownBusy: "Your other file is still being imported; try again shortly",
    busy: "Too many files are being imported; try again shortly",
  },
  account: (request) =>
    (request as { [SESSION_ACCOUNT]?: string })[SESSION_ACCOUNT],
});
