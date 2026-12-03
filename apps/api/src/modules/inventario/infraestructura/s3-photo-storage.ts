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

/**
 * The whole of a call, retries included: the SDK's socket timeouts only log a
 * warning unless told to throw, and a storage that answers a byte at a time
 * never goes quiet. A request to the API waits for this call, so it must end.
 */
export const STORAGE_CALL_MS = 30_000;

/** A storage that cannot be reached fails this soon, and is tried again. */
const CONNECT_MS = 5_000;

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
    requestHandler: { connectionTimeout: CONNECT_MS },
    // Servers that are not Amazon's do not all take the trailing checksums
    // the SDK adds by default.
    requestChecksumCalculation: "WHEN_REQUIRED",
    responseChecksumValidation: "WHEN_REQUIRED",
  });
}

/**
 * Names that say nothing of what failed. A host name with several addresses,
 * all refused, fails with an AggregateError that carries the network's code.
 */
const GENERIC_ERRORS = ["Error", "AggregateError"];

/** The SDK's error code or the network's, never the text the server sent. */
function failureReason(error: unknown): string {
  const { name, code } = (error ?? {}) as { name?: unknown; code?: unknown };
  for (const candidate of [name, code]) {
    if (
      typeof candidate === "string" &&
      !GENERIC_ERRORS.includes(candidate) &&
      /^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(candidate)
    )
      return candidate;
  }
  return "unknown";
}

export interface S3PhotoStorageOptions {
  /** How long the address that shows a photo works. Tests make it short. */
  urlSeconds?: number;
  /** The most a put or a removal may take. Tests make it short. */
  timeoutMs?: number;
}

export function createS3PhotoStorage(
  settings: ObjectStorageSettings,
  options: S3PhotoStorageOptions = {},
): PhotoStorage {
  const urlSeconds = options.urlSeconds ?? PHOTO_URL_SECONDS;
  if (!Number.isInteger(urlSeconds) || urlSeconds < 1) {
    throw new Error("Invalid photo address lifetime");
  }
  const timeoutMs = options.timeoutMs ?? STORAGE_CALL_MS;
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1) {
    throw new Error("Invalid photo storage time limit");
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
  const guarded = async <T>(
    call: (limit: { abortSignal: AbortSignal }) => Promise<T>,
  ): Promise<T> => {
    try {
      return await call({ abortSignal: AbortSignal.timeout(timeoutMs) });
    } catch (error) {
      throw new PhotoStorageError(failureReason(error));
    }
  };

  return {
    async put(key, body) {
      const Key = keyed(key);
      await guarded((limit) =>
        storage.send(
          new PutObjectCommand({
            Bucket: bucket,
            Key,
            Body: body,
            ContentType: PHOTO_CONTENT_TYPE,
          }),
          limit,
        ),
      );
    },
    async remove(key) {
      const Key = keyed(key);
      await guarded((limit) =>
        storage.send(new DeleteObjectCommand({ Bucket: bucket, Key }), limit),
      );
    },
    async presignedUrl(key) {
      const Key = keyed(key);
      // Signing makes no request, so it has no time to limit.
      return guarded(() =>
        getSignedUrl(signer, new GetObjectCommand({ Bucket: bucket, Key }), {
          expiresIn: urlSeconds,
        }),
      );
    },
  };
}
