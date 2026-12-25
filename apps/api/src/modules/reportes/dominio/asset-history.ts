/** What the history of an asset says. Days are `YYYY-MM-DD`. */
export interface AssetHistory {
  organization: string;
  /** The day it is made. */
  day: string;
  asset: {
    code: string;
    name: string;
    category: string;
    brand: string | null;
    model: string | null;
    serialNumber: string | null;
    acquisitionDate: string | null;
    state: "OPERATIVO" | "EN_MANTENCION" | "DE_BAJA";
  };
  /** When and why it was retired, when it was. */
  decommission: { day: string | null; reason: string | null } | null;
  /** In the order they are listed, as the orders and inspections are. */
  movements: readonly {
    day: string;
    kind: "assignment" | "return" | "transfer";
    person: string | null;
    /** Where it was and where it went, by name. */
    from: string | null;
    to: string | null;
    dueOn: string | null;
    note: string | null;
  }[];
  orders: readonly {
    openedOn: string;
    kind: "preventive" | "corrective";
    /** The plan, or the reason it was needed. */
    about: string;
    status: "open" | "done" | "cancelled";
    doneOn: string | null;
  }[];
  inspections: readonly {
    day: string;
    outcome: "APROBADA" | "REPROBADA";
    /** Who signed, when the account has a person, and always the role. */
    by: string | null;
    role: string;
    items: readonly {
      text: string;
      critical: boolean;
      answer: "CUMPLE" | "NO_CUMPLE" | "NO_APLICA";
      note: string | null;
    }[];
  }[];
}
