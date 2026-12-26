export interface Asset {
  id: string;
  code: string;
  name: string;
  categoryId: string;
  /** Where it is; empty when it is inside a cart, which has the place. */
  placeId: string | null;
  /** The cart it is inside; empty when it is in a place of its own. */
  containerId: string | null;
  state: string;
  brand: string | null;
  model: string | null;
  serialNumber: string | null;
  /** A calendar day, `YYYY-MM-DD`. */
  acquisitionDate: string | null;
  /** A calendar day, `YYYY-MM-DD`. */
  expiryDate: string | null;
  /** Whole Chilean pesos, as the residual value. */
  cost: number | null;
  usefulLifeMonths: number | null;
  residualValue: number;
  /** What its QR code carries; only the read by id and a new code answer it. */
  qrToken?: string;
  /** When and why it was retired, as a DE_BAJA asset answers them. */
  decommissionedOn?: string | null;
  decommissionReason?: string | null;
}

/** A cart as a page of the list names it: what its contents show of it. */
export interface Container {
  id: string;
  code: string;
  name: string;
  placeId: string | null;
}
