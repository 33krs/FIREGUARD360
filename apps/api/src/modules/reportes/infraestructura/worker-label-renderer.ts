import path from "node:path";
import {
  LabelSheetFailed,
  type LabelRenderer,
} from "../aplicacion/label-ports";
import type { LabelSheetOrder } from "./label-sheet-worker";
import { renderInThread } from "./render-in-thread";

/** What a document may take before it is given up. */
const TIME_LIMIT = 60_000;

/** 500 labels took about 330 MB. */
const MEMORY_MB = 768;

/** Each document in a thread of its own. */
export function createLabelRenderer({
  timeLimit = TIME_LIMIT,
}: { timeLimit?: number } = {}): LabelRenderer {
  return {
    async render(size, labels) {
      const order: LabelSheetOrder = { size, labels };
      try {
        return await renderInThread(
          path.join(__dirname, "label-sheet-worker.js"),
          order,
          { timeLimit, memoryMb: MEMORY_MB },
        );
      } catch (cause) {
        throw new LabelSheetFailed(cause);
      }
    },
  };
}
