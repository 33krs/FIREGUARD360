import sharp from "sharp";
import {
  createConcurrencyGate,
  type ConcurrencyGate,
} from "../../../common/concurrency-gate";
import {
  MAX_INPUT_PIXELS,
  MAX_INPUT_SIDE,
  MAX_PHOTO_BYTES,
  MAX_PHOTO_SIDE,
  PHOTO_CONTENT_TYPE,
  detectPhotoFormat,
} from "../dominio/photo";
import {
  ImageProcessingFailed,
  UnsupportedImage,
  type CleanImage,
  type ImageCleaner,
} from "../aplicacion/photo-ports";

const WEBP_QUALITY = 80;
/**
 * sharp abandons a conversion that has run this long. The wait for a turn does
 * not count: it starts when the image is opened.
 */
export const DECODE_SECONDS = 20;

// libvips keeps what it has just done in a cache, and what decoding a large
// progressive JPEG needs is not counted against its limit: eight such uploads
// held 2.8 GB. Every photo is a different one, so the cache gains nothing.
sharp.cache(false);

/**
 * Decoding takes hundreds of megabytes and a thread of the pool that also
 * hashes passwords, so only two at a time: the rest wait. One gate for the
 * whole process, whoever makes the cleaner.
 */
const MAX_CONCURRENT_DECODES = 2;
const decodes = createConcurrencyGate(MAX_CONCURRENT_DECODES);

/** sharp's own words for an image that is too big to decode. */
function exceedsPixelLimit(error: unknown): boolean {
  return error instanceof Error && /exceeds pixel limit/i.test(error.message);
}

/** What libvips and its libraries say when the machine fails, not the file. */
const SERVER_WORDS =
  /out of memory|insufficient memory|bad_alloc|cannot allocate|unable to (write|create)|system error|resource temporarily unavailable|too many open files|^timeout:/i;

/**
 * Whether a failure is the server's. The decoder's word on a file is a plain
 * Error with no code; anything else did not come from reading the file. What
 * it says that names no such fault is taken to be about the file.
 */
function isServerFault(error: unknown): boolean {
  const { name, code, message } = (error ?? {}) as {
    name?: unknown;
    code?: unknown;
    message?: unknown;
  };
  return (
    name !== "Error" ||
    code !== undefined ||
    typeof message !== "string" ||
    SERVER_WORDS.test(message)
  );
}

async function redraw(input: Buffer): Promise<CleanImage> {
  const started = Date.now();
  try {
    const image = sharp(input, {
      // A damaged file fails; it is not repaired into something else.
      failOn: "error",
      limitInputPixels: MAX_INPUT_PIXELS,
    });
    // Only the header is read here: the size is known before a pixel is.
    const { width, height } = await image.metadata();
    if (!width || !height) throw new UnsupportedImage("unreadable");
    if (Math.max(width, height) > MAX_INPUT_SIDE)
      throw new UnsupportedImage("size");
    const { data, info } = await image
      .rotate()
      .resize({
        width: MAX_PHOTO_SIDE,
        height: MAX_PHOTO_SIDE,
        fit: "inside",
        withoutEnlargement: true,
      })
      .webp({ quality: WEBP_QUALITY })
      .timeout({ seconds: DECODE_SECONDS })
      .toBuffer({ resolveWithObject: true });
    return {
      data,
      contentType: PHOTO_CONTENT_TYPE,
      width: info.width,
      height: info.height,
    };
  } catch (error) {
    if (error instanceof UnsupportedImage) throw error;
    const cause = { cause: error };
    if (exceedsPixelLimit(error)) throw new UnsupportedImage("size", cause);
    // Of two conversions cut at once, one can be left with "Unknown error":
    // libvips has one buffer of words for the process. The time taken tells.
    const cutShort = Date.now() - started >= DECODE_SECONDS * 1000;
    if (cutShort || isServerFault(error))
      throw new ImageProcessingFailed(cause);
    throw new UnsupportedImage("unreadable", cause);
  }
}

/**
 * The only way an image reaches the storage: it is decoded and drawn again as
 * a WebP. Nothing is copied over, so the EXIF (GPS included), the XMP, the
 * IPTC and the colour profile of the original are gone, and the original is
 * never written anywhere. The orientation the camera recorded is applied
 * first, or the photo would show on its side once it is dropped.
 */
export function createSharpImageCleaner(
  gate: ConcurrencyGate = decodes,
): ImageCleaner {
  return {
    async clean(input) {
      if (input.length > MAX_PHOTO_BYTES) throw new UnsupportedImage("size");
      // The decoder sees only what starts like one of the three formats: none
      // of the others it reads (SVG, TIFF, GIF, HEIC) gets as far as a decoder.
      if (!detectPhotoFormat(input)) throw new UnsupportedImage("type");
      return gate.run(() => redraw(input));
    },
  };
}
