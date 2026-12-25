import { parentPort, Worker, workerData } from "node:worker_threads";

/**
 * Builds a document in a thread of its own, so that the API keeps answering
 * meanwhile. The script posts the bytes back; it is rejected when it fails,
 * ends without a document or takes more than `timeLimit`.
 */
export function renderInThread(
  script: string,
  order: unknown,
  { timeLimit, memoryMb }: { timeLimit: number; memoryMb: number },
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(script, {
      workerData: order,
      resourceLimits: { maxOldGenerationSizeMb: memoryMb },
    });
    // Only the first outcome counts: a promise settles once.
    const settle = (outcome: () => void) => {
      clearTimeout(timer);
      outcome();
      void worker.terminate();
    };
    const fail = (cause: unknown) => settle(() => reject(cause));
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
  });
}

/**
 * What a thread started by `renderInThread` does: draws what it was given and
 * posts it back. A rejection ends the thread, which tells the one that started
 * it. pdfmake rejects with text at times, which Node would bury under a long
 * preamble.
 */
export function answerFromThread<Given>(
  draw: (given: Given) => Promise<Buffer>,
): void {
  if (!parentPort) return;
  const build = async () =>
    parentPort?.postMessage(await draw(workerData as Given));
  void build().catch((reason: unknown) => {
    throw reason instanceof Error ? reason : new Error(String(reason));
  });
}
