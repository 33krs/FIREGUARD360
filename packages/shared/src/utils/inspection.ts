// What an inspection answered by the API must be, and what a form of one sends.
import type { Checklist } from "../types/checklist.ts";
import type { FormReading, Typed } from "../types/form.ts";
import type {
  Answer,
  Inspection,
  InspectionResult,
  Signature,
} from "../types/inspection.ts";
import { hasStrings, isRecord } from "./answers.ts";
import { problems } from "./form.ts";
import { textOf, textProblem } from "./text.ts";

const ANSWERS: readonly string[] = ["CUMPLE", "NO_CUMPLE", "NO_APLICA"];
const OUTCOMES: readonly string[] = ["APROBADA", "REPROBADA"];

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

/** The inspection an answer holds. */
export const readInspectionOf = (body: unknown) =>
  isRecord(body) && isInspection(body.inspection) ? body.inspection : undefined;

const ANSWER_TEXTS: Record<Answer, string> = {
  CUMPLE: "Cumple",
  NO_CUMPLE: "No cumple",
  NO_APLICA: "No aplica",
};
export const answerText = (answer: Answer) => ANSWER_TEXTS[answer];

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
