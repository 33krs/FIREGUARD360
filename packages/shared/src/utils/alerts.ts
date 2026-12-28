// What there is to act on today in an organization, as the alerts route answers
// it and as the web and the app say it.
import { hasStrings, isRecord, listIn } from "./answers.ts";
import { formatDay } from "./asset.ts";

/** In the order they are read: what failed comes first, as in the email. */
const SECTIONS = [
  ["INSPECCION", "Inspecciones con falla crítica"],
  ["MANTENCION", "Mantenciones"],
  ["VENCIMIENTO", "Activos por vencer o vencidos"],
  ["PRESTAMO", "Préstamos no devueltos"],
] as const;

export interface StandingAlert {
  kind: (typeof SECTIONS)[number][0];
  /** `VENCIDO` once the day has passed. */
  stage: string;
  assetId: string;
  assetCode: string;
  assetName: string;
  /** What on the asset it is about. */
  subjectId: string;
  /** A calendar day, `YYYY-MM-DD`. */
  referenceOn: string;
  /** The maintenance plan, for a maintenance alert. */
  planName: string | null;
}

const isAlert = (value: unknown): value is StandingAlert =>
  isRecord(value) &&
  hasStrings(
    value,
    "stage",
    "assetId",
    "assetCode",
    "assetName",
    "subjectId",
    "referenceOn",
  ) &&
  SECTIONS.some(([kind]) => kind === value.kind) &&
  (value.planName === null || typeof value.planName === "string");

export const readAlerts = (body: unknown) => listIn(body, "alerts", isAlert);

/** The kinds that have alerts, each under its title. */
export const alertSections = (alerts: StandingAlert[]) =>
  SECTIONS.flatMap(([kind, title]) => {
    const items = alerts.filter((alert) => alert.kind === kind);
    return items.length ? [{ kind, title, items }] : [];
  });

export const alertCount = (shown: number) =>
  shown === 1 ? "1 aviso" : `${shown} avisos`;

export function alertText({
  kind,
  stage,
  referenceOn,
}: Pick<StandingAlert, "kind" | "stage" | "referenceOn">) {
  const on = formatDay(referenceOn);
  if (kind === "INSPECCION") return `Falló la inspección del ${on}`;
  if (kind === "PRESTAMO") return `Debía devolverse el ${on}`;
  return stage === "VENCIDO" ? `Venció el ${on}` : `Vence el ${on}`;
}
