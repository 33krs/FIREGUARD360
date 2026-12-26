/** One item: what to look at, and whether not meeting it opens an order. */
export interface ChecklistItem {
  text: string;
  critical: boolean;
}

/** A checklist as the API answers it. */
export interface Checklist {
  categoryId: string;
  /** Starts at 1 and grows by one each time the checklist is replaced. */
  version: number;
  items: ChecklistItem[];
  updatedAt: string;
}
