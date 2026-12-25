import path from "node:path";
import {
  PersonSheetFailed,
  type PersonSheetRenderer,
} from "../aplicacion/person-sheet-ports";
import { renderInThread } from "./render-in-thread";

const TIME_LIMIT = 30_000;
const MEMORY_MB = 256;

export function createPersonSheetRenderer({
  timeLimit = TIME_LIMIT,
}: { timeLimit?: number } = {}): PersonSheetRenderer {
  return {
    async render(sheet) {
      try {
        return await renderInThread(
          path.join(__dirname, "person-sheet-worker.js"),
          sheet,
          { timeLimit, memoryMb: MEMORY_MB },
        );
      } catch (cause) {
        throw new PersonSheetFailed(cause);
      }
    },
  };
}
