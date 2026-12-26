// What the camera reads on a label, and where it leads.
import { hasStrings } from "@fireguard/shared";
import { scanProblem } from "../session/messages.ts";
import type { Ask } from "../session/session.ts";

/**
 * The token of a label of ours, `{public address}/q/{token}`. Nothing else of
 * what the camera read is used: the token is asked to the app's own server.
 */
export function labelToken(scanned: string): string | null {
  const found = /^https?:\/\/[^\s?#]+\/q\/([A-Za-z0-9_-]{22})$/i.exec(scanned);
  return found?.[1] ?? null;
}

export interface Found {
  organizationId: string;
  assetId: string;
}

const readFound = (body: unknown): Found | undefined =>
  hasStrings(body, "organizationId", "assetId") ? (body as Found) : undefined;

/** The asset a read code names, or why it names none. */
export async function openLabel(
  ask: Ask,
  scanned: string,
): Promise<{ found: Found } | { problem: string }> {
  const token = labelToken(scanned);
  if (!token)
    return { problem: "Este código no es una etiqueta de FIREGUARD 360." };
  try {
    return { found: await ask(`/qr/${token}`, readFound) };
  } catch (error) {
    return { problem: scanProblem(error) };
  }
}
