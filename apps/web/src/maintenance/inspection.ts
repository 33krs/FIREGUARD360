// An inspection: what was found, item by item, against the checklist of that
// day, and who signed it. What the API answers is checked before it is used,
// and what the form sends is decided here, apart from the screens.
import { hasStrings, isRecord, listIn } from "../api/answers.ts";
import { textOf, textProblem } from "../inventory/assets/asset-decommission.ts";
import { problems, type FormReading, type Typed } from "../inventory/form.ts";
import { roleLabel } from "../organizations/organizations.ts";
import type { Checklist } from "./checklist.ts";

export type Answer = "CUMPLE" | "NO_CUMPLE" | "NO_APLICA";
export type Outcome = "APROBADA" | "REPROBADA";

const ANSWERS: readonly string[] = ["CUMPLE", "NO_CUMPLE", "NO_APLICA"];
const OUTCOMES: readonly string[] = ["APROBADA", "REPROBADA"];

/** One item as it was inspected: the copy of that day and what was found. */
export interface InspectionResult {
  text: string;
  critical: boolean;
  answer: Answer;
  /** Always there when the item was not met. */
  note: string | null;
}

/** Who signed, with what role, and when by the server's clock. */
export interface Signature {
  role: string;
  /** The person linked to the account; none when there is not one. */
  name: string | null;
  /** An instant. */
  signedAt: string;
}

/** An inspection as the API answers it. */
export interface Inspection {
  id: string;
  assetId: string;
  assetCode: string;
  assetName: string;
  outcome: Outcome;
  results: InspectionResult[];
  /** The order a critical item that was not met opened. */
  correctiveOrderId: string | null;
  signature: Signature;
}

const textOrNothing = (value: unknown) =>
  value === null || typeof value === "string";

const isResult = (value: unknown): value is InspectionResult =>
  isRecord(value) &&
  typeof value.text === "string" &&
  typeof value.critical === "boolean" &&
  typeof value.answer === "string" &&
  ANSWERS.includes(value.answer) &&
  textOrNothing(value.note);

const isSignature = (value: unknown): value is Signature =>
  isRecord(value) &&
  hasStrings(value, "role", "signedAt") &&
  textOrNothing(value.name);

export const isInspection = (value: unknown): value is Inspection =>
  isRecord(value) &&
  hasStrings(value, "id", "assetId", "assetCode", "assetName", "outcome") &&
  OUTCOMES.includes(value.outcome as string) &&
  Array.isArray(value.results) &&
  value.results.every(isResult) &&
  textOrNothing(value.correctiveOrderId) &&
  // A failed inspection opened its order, and a passed one opened none.
  (value.outcome === "REPROBADA") === (value.correctiveOrderId !== null) &&
  isSignature(value.signature);

/** A page of the history: each page says where the next begins. */
export interface InspectionPage {
  inspections: Inspection[];
  /** Null when this was the last. */
  nextCursor: string | null;
}

/** A page, when the answer is one. */
export function readInspectionPage(body: unknown): InspectionPage | undefined {
  if (!isRecord(body)) return undefined;
  const inspections = listIn(body, "inspections", isInspection);
  const { nextCursor } = body;
  const goesOn =
    nextCursor === null || (typeof nextCursor === "string" && nextCursor);
  return inspections && goesOn ? { inspections, nextCursor } : undefined;
}

/** The inspection an answer holds. */
export const readInspectionOf = (body: unknown) =>
  isRecord(body) && isInspection(body.inspection) ? body.inspection : undefined;

export const outcomeText = (outcome: Outcome) =>
  outcome === "APROBADA" ? "Aprobada" : "Reprobada";

const ANSWER_TEXTS: Record<Answer, string> = {
  CUMPLE: "Cumple",
  NO_CUMPLE: "No cumple",
  NO_APLICA: "No aplica",
};
export const answerText = (answer: Answer) => ANSWER_TEXTS[answer];

/** Who signed: the person when the account has one, and always the role. */
export const signatureText = ({ role, name }: Signature) =>
  name
    ? `Firmada por ${name} (${roleLabel(role)})`
    : `Firmada por una cuenta con el rol ${roleLabel(role)}`;

/**
 * What is said once an inspection was recorded: how it ended, and what that
 * did. A critical failure opens an order whatever state the asset was in; one
 * that is not critical stays in the results and opens nothing.
 */
export function inspectionSaid({ outcome, results }: Inspection): string {
  const said = `Se registró la inspección: ${outcome === "APROBADA" ? "aprobada" : "reprobada"}.`;
  if (outcome === "REPROBADA")
    return `${said} Se abrió una orden correctiva y el activo queda en mantención.`;
  return results.some(({ answer }) => answer === "NO_CUMPLE")
    ? `${said} Hay ítems que no cumplen, pero ninguno es crítico: no se abrió ninguna orden.`
    : said;
}

const isAnswer = (value: string): value is Answer => ANSWERS.includes(value);

/**
 * Read and check the answers of an inspection against the checklist the
 * inspector was looking at. Each item is answered by `answer-<index>` and may
 * carry a note, `note-<index>`, which a failure cannot do without. The API's
 * rules are repeated because its refusal does not say which item was wrong.
 */
export function readInspectionForm(
  typed: Typed,
  { version, items }: Checklist,
  assetId: string,
): FormReading {
  const found: Record<string, string | undefined> = {};
  const results = items.map((_, index) => {
    const answer = typed(`answer-${index}`);
    const note = textOf(typed(`note-${index}`));
    if (!isAnswer(answer)) {
      found[`answer-${index}`] = "Elija una respuesta.";
      return { answer };
    }
    found[`note-${index}`] = note
      ? textProblem(note, "Escriba una nota que se pueda leer.")
      : answer === "NO_CUMPLE"
        ? "Escriba por qué no cumple."
        : undefined;
    return note ? { answer, note } : { answer };
  });
  return { errors: problems(found), body: { assetId, version, results } };
}
