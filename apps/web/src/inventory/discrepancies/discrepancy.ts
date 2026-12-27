// What the app did without signal and could not be applied: what the API keeps
// for review, and the words for it.
import { lateReasonText } from "@fireguard/shared";
import { hasStrings, isRecord, listIn } from "../../api/answers.ts";
import type { Answer } from "../../maintenance/inspection.ts";
import { roleLabel } from "../../organizations/organizations.ts";

const TITLES = {
  assignment: "Entrega",
  return: "Devolución",
  inspection: "Inspección",
} as const;

export type DiscrepancyKind = keyof typeof TITLES;

export interface Author {
  /** Of the person linked to the account, when there is one. */
  name: string | null;
  role: string;
}

export interface AnsweredItem {
  /** As the app showed it, when it said. */
  text: string | null;
  answer: Answer;
  note: string | null;
}

export interface Asked {
  person: string | null;
  destination: string | null;
  dueOn: string | null;
  note: string | null;
  results: AnsweredItem[] | null;
}

export interface Discrepancy {
  id: string;
  kind: DiscrepancyKind;
  asset: { id: string; code: string; name: string };
  reason: string;
  occurredAt: string;
  receivedAt: string;
  by: Author;
  asked: Asked;
}

const textOrNothing = (value: unknown) =>
  value === null || typeof value === "string";

const ANSWERS: readonly string[] = ["CUMPLE", "NO_CUMPLE", "NO_APLICA"];

const isAnswered = (value: unknown): value is AnsweredItem =>
  hasStrings(value, "answer") &&
  isRecord(value) &&
  ANSWERS.includes(value.answer as string) &&
  textOrNothing(value.text) &&
  textOrNothing(value.note);

const isAsked = (value: unknown): value is Asked =>
  isRecord(value) &&
  ["person", "destination", "dueOn", "note"].every((field) =>
    textOrNothing(value[field]),
  ) &&
  (value.results === null ||
    (Array.isArray(value.results) && value.results.every(isAnswered)));

const isDiscrepancy = (value: unknown): value is Discrepancy =>
  hasStrings(value, "id", "reason", "occurredAt", "receivedAt") &&
  isRecord(value) &&
  typeof value.kind === "string" &&
  Object.hasOwn(TITLES, value.kind) &&
  hasStrings(value.asset, "id", "code", "name") &&
  hasStrings(value.by, "role") &&
  isRecord(value.by) &&
  textOrNothing(value.by.name) &&
  isAsked(value.asked);

export const readDiscrepancies = (body: unknown) =>
  listIn(body, "discrepancies", isDiscrepancy);

export const titleText = (kind: DiscrepancyKind) => TITLES[kind];

export const authorText = ({ name, role }: Author) =>
  `${name ?? "Una cuenta sin persona vinculada"} (${roleLabel(role)})`;

/** By the reason the API keeps, worded as the app words it too. */
export const reasonText = lateReasonText;
