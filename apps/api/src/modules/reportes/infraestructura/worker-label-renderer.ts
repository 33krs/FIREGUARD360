import path from "node:path";
import { Worker } from "node:worker_threads";
import {
  LabelSheetFailed,
  type LabelRenderer,
} from "../aplicacion/label-ports";
import type { LabelSheetOrder } from "./label-sheet-worker";

/** What a document may take before it is given up. */
const TIME_LIMIT = 60_000;

/** 500 labels took about 330 MB. */
const MEMORY_MB = 768;

/**
 * Each document in a thread of its own, so that the API keeps answering while
 * it is built and gets the memory back when it is done.
 */
export function createLabelRenderer({
  timeLimit = TIME_LIMIT,
}: { timeLimit?: number } = {}): LabelRenderer {
  return {
    render: (size, labels) =>
      new Promise((resolve, reject) => {
        const order: LabelSheetOrder = { size, labels };
        const worker = new Worker(
          path.join(__dirname, "label-sheet-worker.js"),
          {
            workerData: order,
            resourceLimits: { maxOldGenerationSizeMb: MEMORY_MB },
          },
        );
        // Only the first outcome counts: a promise settles once.
        const settle = (outcome: () => void) => {
          clearTimeout(timer);
          outcome();
          void worker.terminate();
        };
        const fail = (cause: unknown) =>
          settle(() => reject(new LabelSheetFailed(cause)));
        const timer = setTimeout(
          () => fail(new Error("It took too long")),
          timeLimit,
        );
        worker.once("message", (document: Uint8Array) =>
          settle(() => resolve(Buffer.from(document))),
        );
        worker.once("error", fail);
        worker.once("exit", () =>
          fail(new Error("The thread ended without a document")),
        );
      }),
  };
}
