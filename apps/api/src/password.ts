import { randomBytes } from "node:crypto";
import { Algorithm, Version, hash, verify } from "@node-rs/argon2";

const PASSWORD_HASH =
  /^\$argon2id\$v=19\$m=19456,t=2,p=1\$[A-Za-z0-9+/]{21}[AQgw]\$[A-Za-z0-9+/]{42}[AEIMQUYcgkosw048]$/;

/** Only invited accounts may use the lower minimum. */
export async function hashPassword(
  password: string,
  minimumLength: 8 | 10 = 10,
): Promise<string> {
  if (Array.from(password).length < minimumLength) {
    throw new RangeError(
      `Password must contain at least ${minimumLength} characters`,
    );
  }
  return hash(password, {
    algorithm: Algorithm.Argon2id,
    version: Version.V0x13,
    memoryCost: 19456,
    timeCost: 2,
    parallelism: 1,
    outputLen: 32,
    salt: randomBytes(16),
  });
}

export async function verifyPassword(
  encodedHash: string,
  password: string,
): Promise<boolean> {
  // Only accept the known bounded parameters before invoking the native verifier.
  if (!PASSWORD_HASH.test(encodedHash)) return false;
  return verify(encodedHash, password);
}
