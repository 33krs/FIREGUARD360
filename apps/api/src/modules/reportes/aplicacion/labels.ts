// Sheets of QR labels. Making one changes nothing, so it is not audited.
import type { PrismaClient } from "../../../generated/prisma/client";
import { listAssetsForLabels, type LabelSelection } from "../../inventario";
import { canonicalOrganizationId as canonicalUuid } from "../../../common/organization-scope";
import {
  byCode,
  isLabelSize,
  MAX_LABELS,
  type LabelSize,
} from "../dominio/label-sheet";
import type { LabelRenderer } from "./label-ports";

export class InvalidLabelRequest extends Error {}
export class NothingToLabel extends Error {}
export class TooManyLabels extends Error {}

export interface LabelRequest {
  size: LabelSize;
  selection: LabelSelection;
}

function identifier(value: unknown): string {
  const id = typeof value === "string" ? canonicalUuid(value) : null;
  if (!id) throw new InvalidLabelRequest();
  return id;
}

function namedAssets(value: unknown): LabelSelection {
  if (!Array.isArray(value) || value.length === 0)
    throw new InvalidLabelRequest();
  // Before anything is done with each of them.
  const assetIds = [...new Set(value.map(identifier))];
  if (assetIds.length > MAX_LABELS) throw new TooManyLabels();
  return { assetIds };
}

const SELECTORS: Record<string, (value: unknown) => LabelSelection> = {
  assetIds: namedAssets,
  placeId: (value) => ({ placeId: identifier(value) }),
  containerId: (value) => ({ containerId: identifier(value) }),
};

/** `size` and exactly one of `assetIds`, `placeId` and `containerId`. */
export function readLabelRequest(
  sent: Readonly<Record<string, unknown>>,
): LabelRequest {
  const { size, ...rest } = sent;
  const [selector, ...others] = Object.keys(rest);
  if (
    !isLabelSize(size) ||
    others.length > 0 ||
    !selector ||
    !Object.hasOwn(SELECTORS, selector)
  )
    throw new InvalidLabelRequest();
  return { size, selection: SELECTORS[selector](rest[selector]) };
}

/** The PDF with a label for each asset of the selection, by code. */
export async function makeLabelSheet(
  db: PrismaClient,
  renderer: LabelRenderer,
  publicUrl: string,
  organizationId: string,
  { size, selection }: LabelRequest,
): Promise<Buffer> {
  const assets = await listAssetsForLabels(
    db,
    organizationId,
    selection,
    MAX_LABELS,
  );
  if (assets.length === 0) throw new NothingToLabel();
  if (assets.length > MAX_LABELS) throw new TooManyLabels();
  const labels = [...assets].sort(byCode).map(({ code, name, qrToken }) => ({
    code,
    name,
    // The public address ends with a slash, and a token needs no escaping.
    address: `${publicUrl}q/${qrToken}`,
  }));
  return renderer.render(size, labels);
}
