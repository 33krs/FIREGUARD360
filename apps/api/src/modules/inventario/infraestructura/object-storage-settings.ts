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

/** A space, a control character or a line break anywhere in a value. */
function hasUnsafeCharacter(value: string): boolean {
  return [...value].some((character) => {
    const code = character.codePointAt(0) ?? 0;
    return code <= 0x20 || code === 0x7f || /\s/.test(character);
  });
}

/** An origin, with nothing after it. The error names the setting only. */
function readEndpoint(name: string, value: string): URL {
  let url: URL;
  try {
    // The parser drops tabs and line breaks inside a value, so look first.
    if (hasUnsafeCharacter(value)) throw new Error("unsafe");
    url = new URL(value);
  } catch {
    throw new Error(`invalid ${name}`);
  }
  if (
    (url.protocol !== "http:" && url.protocol !== "https:") ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    url.pathname !== "/" ||
    url.port === "0"
  ) {
    throw new Error(`invalid ${name}`);
  }
  return url;
}

/** The rules of an S3 bucket name that matter here. */
function isBucketName(value: string): boolean {
  return (
    /^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(value) &&
    !value.includes("..") &&
    // Not an address, and none of the prefixes and suffixes S3 keeps for itself.
    !/^[0-9]+(\.[0-9]+){3}$/.test(value) &&
    !value.startsWith("xn--") &&
    !value.startsWith("sthree-") &&
    !value.endsWith("-s3alias")
  );
}

/** A signed address may be plain HTTP only if it never leaves this machine. */
function travelsSafely(url: URL): boolean {
  return url.protocol === "https:" || LOOPBACK_HOSTS.has(url.hostname);
}

/**
 * Read the object storage settings. Errors name the setting, never its value.
 * `S3_PUBLIC_ENDPOINT` defaults to `S3_ENDPOINT` only when that one is HTTPS or
 * on this machine: the browser is sent the address the photo is signed for.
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
  if (!isBucketName(bucket)) throw new Error("invalid S3_BUCKET");
  if (hasUnsafeCharacter(accessKeyId))
    throw new Error("invalid S3_ACCESS_KEY_ID");
  if (hasUnsafeCharacter(secretAccessKey))
    throw new Error("invalid S3_SECRET_ACCESS_KEY");
  const publicUrl = env.S3_PUBLIC_ENDPOINT
    ? readEndpoint("S3_PUBLIC_ENDPOINT", env.S3_PUBLIC_ENDPOINT)
    : internal;
  if (!travelsSafely(publicUrl)) {
    throw new Error(
      env.S3_PUBLIC_ENDPOINT
        ? "invalid S3_PUBLIC_ENDPOINT"
        : "missing S3_PUBLIC_ENDPOINT",
    );
  }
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
