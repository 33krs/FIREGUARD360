import type { AssetPage } from "../types/asset-page.ts";
import { isRecord, listIn } from "./answers.ts";
import { isAsset, isContainer } from "./asset.ts";

/** A page, when the answer is one. */
export function readAssetPage(body: unknown): AssetPage | undefined {
  if (!isRecord(body)) return undefined;
  const assets = listIn(body, "assets", isAsset);
  const containers = listIn(body, "containers", isContainer);
  const { nextCursor } = body;
  const cursor =
    nextCursor === null || (typeof nextCursor === "string" && nextCursor)
      ? nextCursor
      : undefined;
  return assets && containers && cursor !== undefined
    ? { assets, containers, nextCursor: cursor }
    : undefined;
}
