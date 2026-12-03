import type { PHOTO_CONTENT_TYPE } from "../dominio/photo";

/** Why a file is not a photo: too big, not a JPEG, PNG or WebP, or broken. */
export type UnsupportedImageReason = "size" | "type" | "unreadable";

/** `cause`, when there is one, is what the decoder said: for the log only. */
export class UnsupportedImage extends Error {
  constructor(
    readonly reason: UnsupportedImageReason,
    options?: ErrorOptions,
  ) {
    super("Unsupported image", options);
    this.name = "UnsupportedImage";
  }
}

/**
 * The server could not turn the image into a photo (no memory, no disk, too
 * long), which says nothing about the file. `cause` is for the log only.
 */
export class ImageProcessingFailed extends Error {
  constructor(options?: ErrorOptions) {
    super("Image processing failed", options);
    this.name = "ImageProcessingFailed";
  }
}

/** The photo that is stored: new pixels, with nothing of the original left. */
export interface CleanImage {
  data: Buffer;
  contentType: typeof PHOTO_CONTENT_TYPE;
  width: number;
  height: number;
}

export interface ImageCleaner {
  /** Throws UnsupportedImage or ImageProcessingFailed. The input is never kept. */
  clean(input: Buffer): Promise<CleanImage>;
}

/**
 * A failed call to the storage. The reason is a code and nothing the server
 * said, so it is safe to log; the original error is not kept either.
 */
export class PhotoStorageError extends Error {
  constructor(readonly reason: string) {
    super("Photo storage failed");
    this.name = "PhotoStorageError";
  }
}

/** Where the photos are kept. A key is the one the service made for a photo. */
export interface PhotoStorage {
  put(key: string, body: Buffer): Promise<void>;
  /** Removing what is not there is not a failure. */
  remove(key: string): Promise<void>;
  /** An address that shows the photo, signed for a few minutes. */
  presignedUrl(key: string): Promise<string>;
}
