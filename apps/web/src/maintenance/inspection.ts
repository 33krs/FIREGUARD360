// An inspection: what was found, item by item, against the checklist of that
// day, and who signed it. What the API answers is checked before it is used,
// and what the form sends is decided here, apart from the screens.
import {
  answerText,
  inspectionSaid,
  isInspection,
  readInspectionForm,
  readInspectionOf,
  type Answer,
  type Inspection,
  type InspectionResult,
  type Outcome,
  type Signature,
} from "@fireguard/shared";
import { isRecord, listIn } from "../api/answers.ts";
import { roleLabel } from "../organizations/organizations.ts";

export {
  answerText,
  inspectionSaid,
  isInspection,
  readInspectionForm,
  readInspectionOf,
  type Answer,
  type Inspection,
  type InspectionResult,
  type Outcome,
  type Signature,
};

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

export const outcomeText = (outcome: Outcome) =>
  outcome === "APROBADA" ? "Aprobada" : "Reprobada";

/** Who signed: the person when the account has one, and always the role. */
export const signatureText = ({ role, name }: Signature) =>
  name
    ? `Firmada por ${name} (${roleLabel(role)})`
    : `Firmada por una cuenta con el rol ${roleLabel(role)}`;
