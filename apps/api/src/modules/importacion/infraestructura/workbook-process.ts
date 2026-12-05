// Runs in a process of its own: reading a workbook does not let go until it is
// done, and a hostile one can use up the memory of whatever reads it. A thread
// with a memory limit is not enough: ending one whose memory is nearly full can
// abort the whole process it belongs to, which here must not be the API. Inside
// this process a thread still holds the limit, so that running out of memory is
// answered instead of crashing.
import {
  isMainThread,
  parentPort,
  Worker,
  workerData,
} from "node:worker_threads";
import { readSheet } from "read-excel-file/node";
import { MAX_CELL_TEXT } from "../dominio/row";
import {
  FileRefused,
  readSheetRows,
  type Cell,
  type FileReason,
  type SheetRow,
} from "../dominio/sheet";
import { boundedZip } from "./bounded-zip";

/**
 * Enough for the largest sheet that is taken, with room to spare; a file that
 * needs more, such as one pointing at a cell millions of rows away, is refused.
 */
const MEMORY_MB = 256;

export type WorkbookAnswer =
  { rows: SheetRow[] } | { reason: FileReason; columns?: string[] };

/**
 * Cut where a text is already too long to be any value, so that one text
 * repeated in every cell does not weigh in the process that asked.
 */
const cut = (cell: Cell): Cell =>
  typeof cell === "string" ? cell.slice(0, MAX_CELL_TEXT + 1) : cell;

async function read(file: Uint8Array): Promise<WorkbookAnswer> {
  try {
    // Only stored values are read: no formula is evaluated.
    const matrix = (await readSheet(
      boundedZip(Buffer.from(file)),
    )) as unknown as Cell[][];
    return { rows: readSheetRows(matrix.map((cells) => cells.map(cut))) };
  } catch (error) {
    // What the library says of a file it cannot read quotes the file, so it is
    // neither passed on nor logged.
    return error instanceof FileRefused
      ? { reason: error.reason, columns: error.columns }
      : { reason: "unreadable" };
  }
}

/** In the process: read each file in a thread that holds the memory limit. */
function serve(): void {
  process.on("message", (file: Uint8Array) => {
    const reader = new Worker(__filename, {
      workerData: file,
      resourceLimits: { maxOldGenerationSizeMb: MEMORY_MB },
    });
    reader.on("message", (answer: WorkbookAnswer) => process.send?.(answer));
    reader.on("error", (error: Error & { code?: string }) => {
      if (error.code !== "ERR_WORKER_OUT_OF_MEMORY") process.exit(1);
      process.send?.({ reason: "expands_too_much" } satisfies WorkbookAnswer);
    });
  });
  // Whoever asked ends this process once it has the answer; if it goes away
  // first, this process ends too.
  process.on("disconnect", () => process.exit());
}

if (isMainThread) serve();
else {
  const port = parentPort;
  void read(workerData as Uint8Array).then((answer) =>
    port?.postMessage(answer),
  );
  // The thread is not left to end on its own: the process is ended instead.
  port?.on("message", () => undefined);
}
