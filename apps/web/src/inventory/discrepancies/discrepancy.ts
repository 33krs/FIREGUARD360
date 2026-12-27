// What the app did without signal and could not be applied: what the API keeps
// for review, and the words for it.
import { NOT_A_CART_REASON, NOT_CONTAINABLE_REASON } from "@fireguard/shared";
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

// By the reason the API keeps (see the test that reads them from its source).
const REASONS: Record<string, string> = {
  "The asset has moved since":
    "El activo tuvo otro movimiento antes de que llegara este.",
  "Only an operative asset can be assigned": "El activo no estaba operativo.",
  "A cart cannot be assigned": "Un carro no se asigna a una persona.",
  "The asset is already assigned": "El activo ya estaba asignado.",
  "An inactive person cannot receive material": "La persona estaba inactiva.",
  "The asset is not assigned": "El activo no estaba asignado.",
  "A decommissioned asset cannot be transferred":
    "El activo estaba dado de baja y no se traslada.",
  "An assigned asset cannot be transferred until it is returned":
    "El activo estaba asignado y no se traslada hasta que vuelva.",
  "The asset is already there": "El activo ya estaba ahí.",
  [NOT_A_CART_REASON]: "El carro elegido no podía contener otros activos.",
  [NOT_CONTAINABLE_REASON]:
    "Un activo de Material Mayor no puede estar dentro de un carro.",
  "A decommissioned asset has no maintenance":
    "El activo estaba dado de baja y no se inspecciona.",
  "The category of the asset has no checklist":
    "La categoría del activo ya no tenía pauta.",
  "The checklist changed since it was read":
    "La pauta cambió antes de que llegara la inspección.",
  "The asset was not found": "El activo ya no existe.",
  "The person was not found": "La persona ya no existe.",
  "The place was not found": "El lugar ya no existe.",
  "The container was not found": "El carro ya no existe.",
};

export const reasonText = (reason: string) =>
  Object.hasOwn(REASONS, reason)
    ? REASONS[reason]
    : "El sistema no lo pudo aplicar.";
