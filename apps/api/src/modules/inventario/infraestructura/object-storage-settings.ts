export interface ObjectStorageSettings {
  /** Where the API reaches the storage: inside the machine or its network. */
  endpoint: string;
  /** What the browser reaches. The address that shows a photo is signed for it. */
  publicEndpoint: string;
  region: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
}

type Environment = Record<string, string | undefined>;

const DEFAULT_REGION = "us-east-1";
/** A signed address may be plain HTTP only when it never leaves this machine. */
const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** An origin, with nothing after it. The error names the setting only. */
function readEndpoint(name: string, value: string): URL {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error(`invalid ${name}`);
  }
  if (
    value !== value.trim() ||
    (url.protocol !== "http:" && url.protocol !== "https:") ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    url.pathname !== "/"
  ) {
    throw new Error(`invalid ${name}`);
  }
  return url;
}

/** The rules of an S3 bucket name that matter here. */
function isBucketName(value: string): boolean {
  return (
    /^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(value) && !value.includes("..")
  );
}

/**
 * Read the object storage settings. Errors name the setting, never its value.
 * `S3_PUBLIC_ENDPOINT` is optional and defaults to `S3_ENDPOINT`.
 */
export function readObjectStorageSettings(
  env: Environment,
): ObjectStorageSettings {
  const read = (name: string): string => {
    const value = env[name];
    if (!value) throw new Error(`missing ${name}`);
    return value;
  };
  const endpoint = read("S3_ENDPOINT");
  const bucket = read("S3_BUCKET");
  const accessKeyId = read("S3_ACCESS_KEY_ID");
  const secretAccessKey = read("S3_SECRET_ACCESS_KEY");

  const internal = readEndpoint("S3_ENDPOINT", endpoint);
  const publicUrl = env.S3_PUBLIC_ENDPOINT
    ? readEndpoint("S3_PUBLIC_ENDPOINT", env.S3_PUBLIC_ENDPOINT)
    : internal;
  if (
    env.S3_PUBLIC_ENDPOINT &&
    publicUrl.protocol !== "https:" &&
    !LOOPBACK_HOSTS.has(publicUrl.hostname)
  ) {
    throw new Error("invalid S3_PUBLIC_ENDPOINT");
  }
  if (!isBucketName(bucket)) throw new Error("invalid S3_BUCKET");
  const region = env.S3_REGION || DEFAULT_REGION;
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(region) || region.length > 32) {
    throw new Error("invalid S3_REGION");
  }
  return {
    endpoint: internal.origin,
    publicEndpoint: publicUrl.origin,
    region,
    bucket,
    accessKeyId,
    secretAccessKey,
  };
}
