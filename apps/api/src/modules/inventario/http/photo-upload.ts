import {
  createUploadInterceptor,
  type UploadedBuffer,
} from "../../../common/file-upload";
import { SESSION_ACCOUNT } from "../../identidad";
import { MAX_PHOTO_BYTES } from "../dominio/photo";

export type UploadedPhoto = UploadedBuffer;

/**
 * How many uploads of photos are taken in at once. Each holds up to 10 MB and
 * only two are decoded at a time, so the rest wait holding theirs.
 */
export const MAX_UPLOADS_AT_ONCE = 8;
/** And how many of those places one account holds. */
export const MAX_UPLOADS_PER_ACCOUNT = 3;

/** Take in the upload of a photo: one file in the field `photo`. */
export const PhotoUploadInterceptor = createUploadInterceptor({
  field: "photo",
  maxBytes: MAX_PHOTO_BYTES,
  atOnce: MAX_UPLOADS_AT_ONCE,
  perAccount: MAX_UPLOADS_PER_ACCOUNT,
  messages: {
    tooLarge: "The file is larger than 10 MB",
    ownBusy: "Too many of your photos are being uploaded; try again shortly",
    busy: "Too many photos are being uploaded; try again shortly",
  },
  account: (request) =>
    (request as { [SESSION_ACCOUNT]?: string })[SESSION_ACCOUNT],
});
