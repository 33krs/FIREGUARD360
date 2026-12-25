import path from "node:path";
import {
  AssetHistoryFailed,
  type AssetHistoryRenderer,
} from "../aplicacion/asset-history-ports";
import { renderInThread } from "./render-in-thread";

const TIME_LIMIT = 30_000;
const MEMORY_MB = 256;

export function createAssetHistoryRenderer({
  timeLimit = TIME_LIMIT,
}: { timeLimit?: number } = {}): AssetHistoryRenderer {
  return {
    async render(history) {
      try {
        return await renderInThread(
          path.join(__dirname, "asset-history-worker.js"),
          history,
          { timeLimit, memoryMb: MEMORY_MB },
        );
      } catch (cause) {
        throw new AssetHistoryFailed(cause);
      }
    },
  };
}
