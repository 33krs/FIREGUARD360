// Runs in a thread of its own: pdfmake builds a document without letting go.
import { parentPort, workerData } from "node:worker_threads";
import type { PersonSheet } from "../dominio/person-sheet";
import { drawPersonSheet } from "./person-sheet-document";

async function build(): Promise<void> {
  parentPort?.postMessage(await drawPersonSheet(workerData as PersonSheet));
}

// A rejection ends the thread, which tells the one that started it. pdfmake
// rejects with text at times, which Node would bury under a long preamble.
if (parentPort)
  void build().catch((reason: unknown) => {
    throw reason instanceof Error ? reason : new Error(String(reason));
  });
