// A maintenance work order: what an asset was sent to maintenance for, and how
// it ended. What the API answers is checked before it is used, and what the
// forms send is decided here, apart from the screens.
import { hasStrings, isRecord, listIn } from "../api/answers.ts";
import { formatDay } from "../inventory/assets/asset.ts";
import {
  isCalendarDay,
  textOf,
  textProblem,
} from "../inventory/assets/asset-decommission.ts";
import { problems, type FormReading, type Typed } from "../inventory/form.ts";
import { UUID } from "../inventory/identifier.ts";

export type OrderKind = "preventive" | "corrective";
export type OrderStatus = "open" | "done" | "cancelled";

/** An order as the API answers it. */
export interface Order {
  id: string;
  /** Preventive, for a plan; corrective, with the reason it was needed. */
  kind: OrderKind;
  status: OrderStatus;
  assetId: string;
  assetCode: string;
  assetName: string;
  planId: string | null;
  planName: string | null;
  reason: string | null;
  /** A calendar day, `YYYY-MM-DD`, once it was carried out. */
  doneOn: string | null;
  openedAt: string;
  /** When it was done or cancelled; null while it is open. */
  closedAt: string | null;
}

const KINDS: readonly string[] = ["preventive", "corrective"];
const STATUSES: readonly string[] = ["open", "done", "cancelled"];

const textOrNothing = (value: unknown) =>
  value === null || typeof value === "string";

export const isOrder = (value: unknown): value is Order => {
  if (
    !isRecord(value) ||
    !hasStrings(
      value,
      "id",
      "kind",
      "status",
      "assetId",
      "assetCode",
      "assetName",
      "openedAt",
    ) ||
    !KINDS.includes(value.kind as string) ||
    !STATUSES.includes(value.status as string) ||
    !textOrNothing(value.planId) ||
    !textOrNothing(value.planName) ||
    !textOrNothing(value.reason) ||
    !textOrNothing(value.doneOn) ||
    !textOrNothing(value.closedAt)
  )
    return false;
  // What it is for: a plan, or a reason; never both, never neither.
  const forPlan = value.kind === "preventive";
  if (forPlan) {
    if (value.planId === null || value.planName === null) return false;
    if (value.reason !== null) return false;
  } else if (
    value.reason === null ||
    value.planId !== null ||
    value.planName !== null
  )
    return false;
  // What it says of how it ended agrees with its state.
  const { status, doneOn, closedAt } = value;
  if (status === "open") return doneOn === null && closedAt === null;
  if (status === "done") return doneOn !== null && closedAt !== null;
  return doneOn === null && closedAt !== null;
};

/** A page of the history: each page says where the next begins. */
export interface OrderPage {
  orders: Order[];
  /** Null when this was the last. */
  nextCursor: string | null;
}

/** A page, when the answer is one. */
export function readOrderPage(body: unknown): OrderPage | undefined {
  if (!isRecord(body)) return undefined;
  const orders = listIn(body, "orders", isOrder);
  const { nextCursor } = body;
  const goesOn =
    nextCursor === null || (typeof nextCursor === "string" && nextCursor);
  return orders && goesOn ? { orders, nextCursor } : undefined;
}

/** The order an answer holds. */
export const readOrderOf = (body: unknown) =>
  isRecord(body) && isOrder(body.order) ? body.order : undefined;

export const orderTitle = ({ kind }: Order) =>
  kind === "preventive" ? "Preventiva" : "Correctiva";

/** What it is for: the plan, or the reason it was needed. */
export const orderDetail = ({ planName, reason }: Order) =>
  reason ?? `Plan: ${planName}`;

export const orderStatusText = ({ status, doneOn }: Order) =>
  status === "open"
    ? "Abierta"
    : status === "cancelled" || !doneOn
      ? "Anulada"
      : `Realizada el ${formatDay(doneOn)}`;

/** The states of the address, in Spanish like the rest of it, and the API's. */
const STATUS_TOKENS = {
  abiertas: "open",
  realizadas: "done",
  anuladas: "cancelled",
} as const;

export const STATUS_LABELS: Record<OrderStatus, string> = {
  open: "Abiertas",
  done: "Realizadas",
  cancelled: "Anuladas",
};

export interface OrderFilters {
  /** Empty is every status. */
  status: OrderStatus | "";
  /** Empty is every asset. */
  assetId: string;
}

export const NO_ORDER_FILTERS: OrderFilters = { status: "", assetId: "" };

/**
 * What an address asks for. What cannot be asked for is left out, rather than
 * sent to be refused: an address is typed, shared and kept by anyone.
 */
export function readOrderFilters(params: URLSearchParams): OrderFilters {
  const token = params.get("estado") ?? "";
  const assetId = (params.get("activo") ?? "").toLowerCase();
  return {
    status: Object.hasOwn(STATUS_TOKENS, token)
      ? STATUS_TOKENS[token as keyof typeof STATUS_TOKENS]
      : "",
    assetId: UUID.test(assetId) ? assetId : "",
  };
}

/** The address of the history, as short as it can be: only what is asked for. */
export function orderFiltersAddress({
  status,
  assetId,
}: OrderFilters): URLSearchParams {
  const params = new URLSearchParams();
  const token = Object.entries(STATUS_TOKENS).find(
    ([, name]) => name === status,
  );
  if (token) params.set("estado", token[0]);
  if (assetId) params.set("activo", assetId);
  return params;
}

/** What the API is asked, after the address of the orders, for a page. */
export function ordersQueryString(
  { status, assetId }: OrderFilters,
  cursor?: string,
): string {
  const params = new URLSearchParams();
  if (status) params.set("status", status);
  if (assetId) params.set("assetId", assetId);
  if (cursor) params.set("cursor", cursor);
  const query = params.toString();
  return query ? `?${query}` : "";
}

const NO_DAY = "Escriba la fecha en que se hizo.";
const WRONG_DAY = "Escriba una fecha completa.";

/** The day an order was done: one that has come, as the API takes it. */
function doneDayProblem(
  day: string,
  partial: boolean,
  today: string,
): string | undefined {
  if (partial) return WRONG_DAY;
  if (!day) return NO_DAY;
  if (!isCalendarDay(day)) return WRONG_DAY;
  return day > today ? "La fecha no puede ser posterior a hoy." : undefined;
}

/** The form that sends an asset to maintenance: an order opened, with a reason. */
export function readSendForm(typed: Typed, assetId: string): FormReading {
  const reason = textOf(typed("reason"));
  return {
    errors: problems({
      reason: reason
        ? textProblem(reason, "Escriba un motivo que se pueda leer.")
        : "Escriba el motivo.",
    }),
    body: { kind: "corrective", assetId, reason },
  };
}

/**
 * The form that records a maintenance already done: the plan it was for and
 * the day. `incomplete` names the fields typed only in part, which would
 * otherwise read as empty.
 */
export function readDoneForm(
  typed: Typed,
  incomplete: ReadonlySet<string>,
  { assetId, today }: { assetId: string; today: string },
): FormReading {
  const planId = typed("planId").trim();
  const doneOn = typed("doneOn");
  return {
    errors: problems({
      planId: planId ? undefined : "Elija el plan.",
      doneOn: doneDayProblem(doneOn, incomplete.has("doneOn"), today),
    }),
    body: { kind: "preventive", assetId, planId, doneOn },
  };
}

/** The form that marks an open order as done, on the day it was. */
export function readCompletionForm(
  typed: Typed,
  incomplete: ReadonlySet<string>,
  today: string,
): FormReading {
  const doneOn = typed("doneOn");
  return {
    errors: problems({
      doneOn: doneDayProblem(doneOn, incomplete.has("doneOn"), today),
    }),
    body: { doneOn },
  };
}
