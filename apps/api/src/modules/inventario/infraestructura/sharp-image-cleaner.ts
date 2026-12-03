import sharp from "sharp";
import {
  MAX_INPUT_PIXELS,
  MAX_PHOTO_BYTES,
  MAX_PHOTO_SIDE,
  PHOTO_CONTENT_TYPE,
  detectPhotoFormat,
} from "../dominio/photo";
import { UnsupportedImage, type ImageCleaner } from "../aplicacion/photo-ports";

const WEBP_QUALITY = 80;

/** sharp's own words for an image that is too big to decode. */
function exceedsPixelLimit(error: unknown): boolean {
  return error instanceof Error && /exceeds pixel limit/i.test(error.message);
}

/**
 * The only way an image reaches the storage: it is decoded and drawn again as
 * a WebP. Nothing is copied over, so the EXIF (GPS included), the XMP, the
 * IPTC and the colour profile of the original are gone, and the original is
 * never written anywhere. The orientation the camera recorded is applied
 * first, or the photo would show on its side once it is dropped.
 */
export function createSharpImageCleaner(): ImageCleaner {
  return {
    async clean(input) {
      if (input.length > MAX_PHOTO_BYTES) throw new UnsupportedImage("size");
      // The decoder sees only what starts like one of the three formats: none
      // of the others it reads (SVG, TIFF, GIF, HEIC) gets as far as a decoder.
      if (!detectPhotoFormat(input))
        throw new UnsupportedImage(input.length ? "type" : "unreadable");
      try {
        const image = sharp(input, {
          // A damaged file fails; it is not repaired into something else.
          failOn: "error",
          limitInputPixels: MAX_INPUT_PIXELS,
        });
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
        throw new UnsupportedImage(
          exceedsPixelLimit(error) ? "size" : "unreadable",
        );
      }
    },
  };
}
