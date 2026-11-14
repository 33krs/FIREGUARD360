import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

/** Protect retryable invitation secrets with a dedicated 256-bit key. */
export function createOutboxCipher(encodedKey: string | undefined) {
  if (!encodedKey || !/^[A-Za-z0-9+/]{43}=$/.test(encodedKey)) {
    throw new Error("Invalid outbox encryption key");
  }
  const key = Buffer.from(encodedKey, "base64");
  if (key.length !== 32 || key.toString("base64") !== encodedKey) {
    throw new Error("Invalid outbox encryption key");
  }
  return {
    encrypt(token: string, invitationId: string): string {
      if (!token || !invitationId) throw new Error("Invalid outbox payload");
      const nonce = randomBytes(12);
      const cipher = createCipheriv("aes-256-gcm", key, nonce);
      cipher.setAAD(Buffer.from(invitationId, "utf8"));
      const ciphertext = Buffer.concat([
        cipher.update(token, "utf8"),
        cipher.final(),
      ]);
      return Buffer.concat([nonce, cipher.getAuthTag(), ciphertext]).toString(
        "base64url",
      );
    },
    decrypt(payload: string, invitationId: string): string {
      try {
        if (!invitationId || !/^[A-Za-z0-9_-]+$/.test(payload))
          throw new Error();
        const data = Buffer.from(payload, "base64url");
        if (data.length <= 28 || data.toString("base64url") !== payload)
          throw new Error();
        const decipher = createDecipheriv(
          "aes-256-gcm",
          key,
          data.subarray(0, 12),
        );
        decipher.setAAD(Buffer.from(invitationId, "utf8"));
        decipher.setAuthTag(data.subarray(12, 28));
        return Buffer.concat([
          decipher.update(data.subarray(28)),
          decipher.final(),
        ]).toString("utf8");
      } catch {
        throw new Error("Invalid outbox payload");
      }
    },
  };
}

/** Create a cipher from an explicitly supplied environment without exposing the key. */
export function createConfiguredOutboxCipher(env: {
  INVITATION_OUTBOX_ENCRYPTION_KEY?: string;
}) {
  return createOutboxCipher(env.INVITATION_OUTBOX_ENCRYPTION_KEY);
}
