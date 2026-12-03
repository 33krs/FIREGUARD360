import {
  DeleteObjectCommand,
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { PHOTO_CONTENT_TYPE, PHOTO_URL_SECONDS } from "../dominio/photo";
import {
  PhotoStorageError,
  type PhotoStorage,
} from "../aplicacion/photo-ports";
import type { ObjectStorageSettings } from "./object-storage-settings";

/** A call that gets no answer must fail well before the client gives up. */
const LIMITS = { connectionTimeout: 5_000, requestTimeout: 20_000 };

/**
 * Segments of letters, digits, dot, dash and underscore, each starting with a
 * letter or a digit. The service makes every key, so this refuses anything
 * else rather than escaping it: no `..`, no empty part, no leading slash.
 */
const KEY = /^[A-Za-z0-9][A-Za-z0-9._-]*(\/[A-Za-z0-9][A-Za-z0-9._-]*)*$/;

function newClient(settings: ObjectStorageSettings, endpoint: string) {
  return new S3Client({
    endpoint,
    region: settings.region,
    // `bucket.host` names do not resolve for a server on an address or a port.
    forcePathStyle: true,
    credentials: {
      accessKeyId: settings.accessKeyId,
      secretAccessKey: settings.secretAccessKey,
    },
    maxAttempts: 2,
    // Servers that are not Amazon's do not all take the trailing checksums
    // the SDK adds by default.
    requestChecksumCalculation: "WHEN_REQUIRED",
    responseChecksumValidation: "WHEN_REQUIRED",
    requestHandler: LIMITS,
  });
}

/** The SDK's error code or the network's, never the text the server sent. */
function failureReason(error: unknown): string {
  const { name, code } = (error ?? {}) as { name?: unknown; code?: unknown };
  for (const candidate of [name, code]) {
    if (
      typeof candidate === "string" &&
      candidate !== "Error" &&
      /^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(candidate)
    )
      return candidate;
  }
  return "unknown";
}

export interface S3PhotoStorageOptions {
  /** How long the address that shows a photo works. Tests make it short. */
  urlSeconds?: number;
}

export function createS3PhotoStorage(
  settings: ObjectStorageSettings,
  options: S3PhotoStorageOptions = {},
): PhotoStorage {
  const urlSeconds = options.urlSeconds ?? PHOTO_URL_SECONDS;
  if (!Number.isInteger(urlSeconds) || urlSeconds < 1) {
    throw new Error("Invalid photo address lifetime");
  }
  const bucket = settings.bucket;
  const storage = newClient(settings, settings.endpoint);
  // The signature covers the host, so the address is signed by a client that
  // has the one the browser will use. Signing makes no request.
  const signer =
    settings.publicEndpoint === settings.endpoint
      ? storage
      : newClient(settings, settings.publicEndpoint);

  const keyed = (key: string): string => {
    if (!KEY.test(key)) throw new PhotoStorageError("invalid key");
    return key;
  };
  const guarded = async <T>(call: () => Promise<T>): Promise<T> => {
    try {
      return await call();
    } catch (error) {
      throw new PhotoStorageError(failureReason(error));
    }
  };

  return {
    async put(key, body) {
      const Key = keyed(key);
      await guarded(() =>
        storage.send(
          new PutObjectCommand({
            Bucket: bucket,
            Key,
            Body: body,
            ContentType: PHOTO_CONTENT_TYPE,
          }),
        ),
      );
    },
    async remove(key) {
      const Key = keyed(key);
      await guarded(() =>
        storage.send(new DeleteObjectCommand({ Bucket: bucket, Key })),
      );
    },
    async presignedUrl(key) {
      const Key = keyed(key);
      return guarded(() =>
        getSignedUrl(signer, new GetObjectCommand({ Bucket: bucket, Key }), {
          expiresIn: urlSeconds,
        }),
      );
    },
  };
}
