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
  UnsupportedImage,
  type CleanImage,
  type ImageCleaner,
} from "../aplicacion/photo-ports";

const WEBP_QUALITY = 80;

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

async function redraw(input: Buffer): Promise<CleanImage> {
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
      .toBuffer({ resolveWithObject: true });
    return {
      data,
      contentType: PHOTO_CONTENT_TYPE,
      width: info.width,
      height: info.height,
    };
  } catch (error) {
    if (error instanceof UnsupportedImage) throw error;
    throw new UnsupportedImage(
      exceedsPixelLimit(error) ? "size" : "unreadable",
    );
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
