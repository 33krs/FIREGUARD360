// What is due: each asset a plan covers, with the day it falls due. The API
// works it out when asked, so what is shown is never older than the question.
import { hasStrings, isRecord, listIn } from "../api/answers.ts";
import { formatDay } from "../inventory/assets/asset.ts";

/** One asset of one plan. */
export interface DueItem {
  planId: string;
  planName: string;
  assetId: string;
  assetCode: string;
  assetName: string;
  /** A calendar day, `YYYY-MM-DD`. */
  dueOn: string;
  /** The day it was last done under this plan; null when it never was. */
  lastDoneOn: string | null;
  /** Whether `dueOn` is before today, in Santiago. */
  overdue: boolean;
}

const isDueItem = (value: unknown): value is DueItem =>
  isRecord(value) &&
  hasStrings(
    value,
    "planId",
    "planName",
    "assetId",
    "assetCode",
    "assetName",
    "dueOn",
  ) &&
  (value.lastDoneOn === null || typeof value.lastDoneOn === "string") &&
  typeof value.overdue === "boolean";

export const readDue = (body: unknown) => listIn(body, "due", isDueItem);

export const dueText = ({ overdue, dueOn }: DueItem) =>
  overdue
    ? `Vencida desde el ${formatDay(dueOn)}`
    : `Vence el ${formatDay(dueOn)}`;

export const lastDoneText = ({ lastDoneOn }: DueItem) =>
  lastDoneOn ? `Última vez: ${formatDay(lastDoneOn)}` : "Nunca se hizo";
