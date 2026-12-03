/** What the plan fixes about the photos of an asset (section 7). */
export const MAX_PHOTOS_PER_ASSET = 5;
export const MAX_PHOTO_BYTES = 10 * 1024 * 1024;
export const MAX_PHOTO_SIDE = 1600;
/** The address that shows a stored photo stops working after this long. */
export const PHOTO_URL_SECONDS = 300;
/** Every stored photo is a WebP: that is the only thing the service writes. */
export const PHOTO_CONTENT_TYPE = "image/webp";
/**
 * The most pixels an image may have to be decoded: a camera of 48 megapixels
 * is within it. A small file can hold far more (a compressed PNG of 64 million
 * pixels takes less than 200 KB), and decoding is what costs memory.
 */
export const MAX_INPUT_PIXELS = 50_000_000;

/**
 * The longest side an image may have to be decoded. It bounds the cost of
 * decoding, which pixels alone do not: 50 million in one row took 1.3 GB from a
 * file of 146 KB. It is not a limit of WebP, whose sides hold 16,383 at most:
 * what is stored is far smaller (`MAX_PHOTO_SIDE`).
 */
export const MAX_INPUT_SIDE = 16_384;

/** Where a photo is kept: nothing but identifiers, never a name sent. */
export function photoKey(
  organizationId: string,
  assetId: string,
  photoId: string,
): string {
  return `organizations/${organizationId}/assets/${assetId}/${photoId}.webp`;
}

/**
 * Each photo of an asset takes one of the slots, so the database can hold the
 * limit. The lowest one not taken, or undefined when none is left.
 */
export function freeSlot(taken: readonly number[]): number | undefined {
  return Array.from({ length: MAX_PHOTOS_PER_ASSET }, (_, slot) => slot).find(
    (slot) => !taken.includes(slot),
  );
}

export type PhotoFormat = "jpeg" | "png" | "webp";

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

function startsWith(bytes: Uint8Array, signature: number[], at = 0): boolean {
  return signature.every((byte, index) => bytes[at + index] === byte);
}

/**
 * The format a file's first bytes announce, or null for anything else. It is
 * what the file starts with, not what its name or its declared type says, and
 * it is checked before any decoder sees the file: a decoder reads far more
 * formats (SVG, TIFF, GIF, HEIC) than a photo may be.
 */
export function detectPhotoFormat(bytes: Uint8Array): PhotoFormat | null {
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return "jpeg";
  if (startsWith(bytes, PNG_SIGNATURE)) return "png";
  // "RIFF", a length, then "WEBP".
  if (
    startsWith(bytes, [0x52, 0x49, 0x46, 0x46]) &&
    startsWith(bytes, [0x57, 0x45, 0x42, 0x50], 8)
  )
    return "webp";
  return null;
}
