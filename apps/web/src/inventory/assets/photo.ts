// The photos of an asset, as the API answers them and takes them.
import { hasStrings, isRecord, listIn } from "../../api/answers.ts";

export interface Photo {
  id: string;
  /** The one that stands for the asset. */
  main: boolean;
  /** Shows the photo to whoever has it, for a few minutes. */
  url: string;
}

export const MAX_PHOTOS = 5;
export const MAX_PHOTO_BYTES = 10 * 1024 * 1024;
/** Declared on the form, so that a phone hands over a JPEG, not its own format. */
export const PHOTO_TYPES = "image/jpeg,image/png,image/webp";

const isPhoto = (value: unknown): value is Photo =>
  hasStrings(value, "id", "url") &&
  isRecord(value) &&
  typeof value.main === "boolean";

export const readPhotos = (body: unknown) => listIn(body, "photos", isPhoto);

export const readPhoto = (body: unknown): Photo | undefined =>
  isRecord(body) && isPhoto(body.photo) ? body.photo : undefined;
