export type Answer = "CUMPLE" | "NO_CUMPLE" | "NO_APLICA";
export type Outcome = "APROBADA" | "REPROBADA";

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
