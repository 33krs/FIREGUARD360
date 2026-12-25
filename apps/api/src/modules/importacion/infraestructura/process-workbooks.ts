import { fork } from "node:child_process";
import path from "node:path";
import writeExcelFile from "write-excel-file/node";
import type { Workbooks } from "../aplicacion/ports";
import {
  COLUMNS,
  FileRefused,
  type Cell,
  type SheetRow,
} from "../dominio/sheet";
import type { WorkbookAnswer } from "./workbook-process";

/** What reading a file may take before it is given up. */
const TIME_LIMIT = 20_000;
/** How a process that needed more memory than it could take ends. */
const OUT_OF_MEMORY: readonly NodeJS.Signals[] = ["SIGABRT", "SIGKILL"];

/** The type is always said, so that no text is taken for anything else. */
function written(cell: Cell) {
  if (typeof cell === "string") return { type: String, value: cell };
  if (cell instanceof Date)
    return { type: Date, value: cell, format: "dd/mm/yyyy" };
  return cell;
}

/** Each file is read in a process of its own, under limits of time and memory. */
export function createWorkbooks({
  timeLimit = TIME_LIMIT,
}: { timeLimit?: number } = {}): Workbooks {
  return {
    template: () => writeExcelFile([[...COLUMNS]]).toBuffer(),
    write: (rows) =>
      writeExcelFile(rows.map((cells) => cells.map(written))).toBuffer(),
    read: (file) =>
      new Promise<SheetRow[]>((resolve, reject) => {
        const reader = fork(path.join(__dirname, "workbook-process.js"), [], {
          // None of the API's own flags, such as an inspector.
          execArgv: [],
          // Nothing of the API's environment, which holds its secrets.
          env: {},
          // Values such as dates arrive as they are.
          serialization: "advanced",
          // Nothing it prints is kept: it could quote the file.
          stdio: ["ignore", "ignore", "ignore", "ipc"],
        });
        let settled = false;
        // Only the first outcome counts, and the process is not left behind.
        const settle = (outcome: () => void) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          reader.kill("SIGKILL");
          outcome();
        };
        const fail = (error: Error) => settle(() => reject(error));
        const timer = setTimeout(
          () => fail(new FileRefused("unreadable")),
          timeLimit,
        );
        reader.once("message", (answer) => {
          const read = answer as WorkbookAnswer;
          settle(() =>
            "rows" in read
              ? resolve(read.rows)
              : reject(new FileRefused(read.reason, read.columns)),
          );
        });
        reader.on("error", fail);
        reader.once("exit", (code, signal) =>
          fail(
            signal && OUT_OF_MEMORY.includes(signal)
              ? new FileRefused("expands_too_much")
              : new Error(`The reader ended without an answer: ${code}`),
          ),
        );
        reader.send(new Uint8Array(file), (error) => {
          if (error) fail(error);
        });
      }),
  };
}
