// Which alerts a day raises. Pure: what there is to warn about and today's day
// are passed in. An alert is identified by its kind, stage, asset, subject and
// the day it is about, so computing it again the next day gives the same one.

export type AlertKind =
  "MANTENCION" | "VENCIMIENTO" | "PRESTAMO" | "INSPECCION";

export type AlertStage =
  "DIAS_30" | "DIAS_15" | "DIAS_7" | "VENCIDO" | "INMEDIATA";

export interface Alert {
  kind: AlertKind;
  stage: AlertStage;
  assetId: string;
  /**
   * What on the asset it is about: the plan, the loan, the inspection, or the
   * asset itself for its expiry. Two plans due the same day are two alerts.
   */
  subjectId: string;
  /** `YYYY-MM-DD`: the day it falls due, or the day of the inspection. */
  referenceOn: string;
}

/** What could raise an alert. Only live assets belong here. */
export interface AlertSources {
  maintenance: readonly { planId: string; assetId: string; dueOn: string }[];
  expiries: readonly { assetId: string; expiresOn: string }[];
  /** Loans not returned that have a committed day. */
  loans: readonly { assignmentId: string; assetId: string; dueOn: string }[];
  /**
   * Inspections that failed: with the corrective order still open, or made
   * since the last run.
   */
  failures: readonly {
    inspectionId: string;
    assetId: string;
    inspectedOn: string;
  }[];
}

const MILLISECONDS_A_DAY = 86_400_000;

/** Calendar days from one `YYYY-MM-DD` to another. */
const daysBetween = (from: string, to: string): number =>
  (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) /
  MILLISECONDS_A_DAY;

/**
 * The stage of something that falls due on a day. Each warning is a window, so
 * a run that was missed loses nothing; the day itself has not passed yet.
 */
export function stageFor(day: string, today: string): AlertStage | null {
  const left = daysBetween(today, day);
  if (left < 0) return "VENCIDO";
  if (left <= 7) return "DIAS_7";
  if (left <= 15) return "DIAS_15";
  if (left <= 30) return "DIAS_30";
  return null;
}

export function alertsOn(sources: AlertSources, today: string): Alert[] {
  const falling = (
    kind: AlertKind,
    assetId: string,
    subjectId: string,
    referenceOn: string,
  ): Alert[] => {
    const stage = stageFor(referenceOn, today);
    return stage ? [{ kind, stage, assetId, subjectId, referenceOn }] : [];
  };
  return [
    ...sources.maintenance.flatMap(({ planId, assetId, dueOn }) =>
      falling("MANTENCION", assetId, planId, dueOn),
    ),
    ...sources.expiries.flatMap(({ assetId, expiresOn }) =>
      falling("VENCIMIENTO", assetId, assetId, expiresOn),
    ),
    // A loan warns only once it is late.
    ...sources.loans.flatMap(({ assignmentId, assetId, dueOn }) =>
      stageFor(dueOn, today) === "VENCIDO"
        ? falling("PRESTAMO", assetId, assignmentId, dueOn)
        : [],
    ),
    ...sources.failures.map(
      ({ inspectionId, assetId, inspectedOn }): Alert => ({
        kind: "INSPECCION",
        stage: "INMEDIATA",
        assetId,
        subjectId: inspectionId,
        referenceOn: inspectedOn,
      }),
    ),
  ];
}
