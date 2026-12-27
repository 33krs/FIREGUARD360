// What the app did without signal and was refused, because things were no
// longer as the phone knew them: kept for who manages the inventory. Pure, like
// the rest of the domain.

export const DISCREPANCY_KINDS = {
  assignment: "ASIGNACION",
  return: "DEVOLUCION",
  inspection: "INSPECCION",
} as const;

export type DiscrepancyKind = keyof typeof DISCREPANCY_KINDS;

export const KIND_NAMES = {
  ASIGNACION: "assignment",
  DEVOLUCION: "return",
  INSPECCION: "inspection",
} as const satisfies Record<
  (typeof DISCREPANCY_KINDS)[DiscrepancyKind],
  DiscrepancyKind
>;

/** Why one is refused when what it names is not there. */
export const GONE = {
  asset: "The asset was not found",
  person: "The person was not found",
  place: "The place was not found",
  container: "The container was not found",
} as const;

export interface AnsweredItem {
  /** As the app showed it: the checklist may have changed since. */
  text: string | null;
  answer: string;
  note: string | null;
}

/** What was asked, as it was read: each kind keeps what it uses. */
export interface Asked {
  personId?: string | null;
  placeId?: string | null;
  containerId?: string | null;
  dueOn?: string | null;
  note?: string | null;
  results?: AnsweredItem[];
}

/** Above any checklist item: what is longer is not one, and is not stored. */
const MAX_ITEM_TEXT = 500;

/** The answers with the text the app says it showed for each, if it says. */
export function answeredItems(
  sent: unknown,
  answers: readonly { answer: string; note: string | null }[],
): AnsweredItem[] {
  const texts: unknown[] = Array.isArray(sent) ? sent : [];
  return answers.map(({ answer, note }, index) => {
    const text = texts[index];
    return {
      text:
        typeof text === "string" && text.length <= MAX_ITEM_TEXT ? text : null,
      answer,
      note,
    };
  });
}

/**
 * A refusal that is kept for review: just now, with what refused it, or
 * earlier, under the same operation.
 */
export class KeptForReview extends Error {
  constructor(
    reason: string,
    readonly refusal?: unknown,
  ) {
    super(reason);
  }
}
