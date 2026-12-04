// Runs in a thread of its own: pdfmake builds a document without letting go.
import { parentPort, workerData } from "node:worker_threads";
import type { Label, LabelSize } from "../dominio/label-sheet";
import { drawLabelSheet } from "./label-document";

export interface LabelSheetOrder {
  size: LabelSize;
  labels: readonly Label[];
}

async function build(): Promise<void> {
  const { size, labels } = workerData as LabelSheetOrder;
  parentPort?.postMessage(await drawLabelSheet(size, labels));
}

// A rejection ends the thread, which tells the one that started it. pdfmake
// rejects with text at times, which Node would bury under a long preamble.
if (parentPort)
  void build().catch((reason: unknown) => {
    throw reason instanceof Error ? reason : new Error(String(reason));
  });
