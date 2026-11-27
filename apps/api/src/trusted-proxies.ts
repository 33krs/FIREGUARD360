import { isIP } from "node:net";

/**
 * Addresses or subnets of the reverse proxies whose X-Forwarded-For is believed,
 * from a comma-separated list. Unset means none: the client address is the one
 * of the connection.
 */
export function readTrustedProxies(env: {
  TRUSTED_PROXIES?: string;
}): string[] {
  const value = env.TRUSTED_PROXIES?.trim();
  if (!value) return [];
  return value.split(",").map((part) => {
    const entry = part.trim();
    const [address, prefix, ...rest] = entry.split("/");
    const family = isIP(address);
    // A zero prefix would believe every client.
    const validPrefix =
      prefix === undefined ||
      (/^\d{1,3}$/.test(prefix) &&
        Number(prefix) >= 1 &&
        Number(prefix) <= (family === 4 ? 32 : 128));
    // Express cannot read zones, nor most IPv6 addresses with a dotted tail.
    const unreadable =
      address.includes("%") || (family === 6 && address.includes("."));
    if (!family || unreadable || !validPrefix || rest.length) {
      throw new Error("Invalid TRUSTED_PROXIES");
    }
    return entry;
  });
}
