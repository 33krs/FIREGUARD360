// The summary email of the alerts of a day, in Spanish.

import type { MailMessage } from "../../organizaciones";
import type { AlertKind, AlertStage } from "../dominio/alerts";

/** One alert as the email names it. */
export interface AlertLine {
  kind: AlertKind;
  stage: AlertStage;
  code: string;
  name: string;
  /** `YYYY-MM-DD`: the day it falls due, or the day of the inspection. */
  referenceOn: string;
  /** The maintenance plan, for a maintenance alert. */
  planName: string | null;
}

/** The most alerts a section lists; the rest are counted. */
const LISTED = 50;

/** In the order they are read: what failed comes first. */
const SECTIONS: readonly (readonly [AlertKind, string])[] = [
  ["INSPECCION", "Inspecciones con falla crítica"],
  ["MANTENCION", "Mantenciones"],
  ["VENCIMIENTO", "Activos por vencer o vencidos"],
  ["PRESTAMO", "Préstamos no devueltos"],
];

const longDate = new Intl.DateTimeFormat("es", {
  dateStyle: "long",
  timeZone: "UTC",
});
const inWords = (day: string) => longDate.format(new Date(`${day}T00:00:00Z`));

function what({ kind, stage, referenceOn, planName }: AlertLine): string {
  const on = inWords(referenceOn);
  if (kind === "INSPECCION") return `falló la inspección del ${on}`;
  if (kind === "PRESTAMO") return `debía devolverse el ${on}`;
  const due = stage === "VENCIDO" ? `venció el ${on}` : `vence el ${on}`;
  return kind === "MANTENCION" ? `«${planName}» ${due}` : due;
}

function section(title: string, alerts: AlertLine[]): string[] {
  if (alerts.length === 0) return [];
  const ordered = [...alerts].sort(
    (a, b) =>
      a.referenceOn.localeCompare(b.referenceOn) ||
      a.code.localeCompare(b.code),
  );
  const rest = ordered.length - LISTED;
  return [
    title,
    ...ordered
      .slice(0, LISTED)
      .map((alert) => `- ${alert.code} ${alert.name}: ${what(alert)}`),
    ...(rest > 0 ? [`- y ${rest} más`] : []),
    "",
  ];
}

export function buildAlertMessage(
  publicUrl: string,
  summary: {
    to: string;
    organizationName: string;
    day: string;
    alerts: readonly AlertLine[];
  },
): MailMessage {
  const { to, organizationName, day, alerts } = summary;
  const count =
    alerts.length === 1 ? "1 aviso nuevo" : `${alerts.length} avisos nuevos`;
  return {
    to,
    subject: `${count} en ${organizationName} - FireGuard360`,
    text: [
      `Avisos nuevos de ${organizationName} al ${inWords(day)}.`,
      "",
      ...SECTIONS.flatMap(([kind, title]) =>
        section(
          title,
          alerts.filter((alert) => alert.kind === kind),
        ),
      ),
      "Revíselos en FireGuard360:",
      publicUrl,
    ].join("\n"),
  };
}
