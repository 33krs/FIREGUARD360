// What the phone reminds of by itself, worked out from what its copy says, on
// the days the server warns on.
import { alertText, type Asset, type Holder } from "@fireguard/shared";

/** Days before an expiry; the negative one is the day after it. */
const EXPIRY_DAYS = [30, 15, 7, -1];
/** The hour of the phone's clock. */
const HOUR = 9;
/** iOS keeps no more than these waiting. */
const LIMIT = 64;

/** What of an asset a reminder may be about. */
export interface Dated {
  id: string;
  code: string;
  name: string;
  state: Asset["state"];
  expiryDate: string | null;
  holder: Holder | null;
}

export interface Reminder {
  /** The same for the same warning, however often it is worked out. */
  id: string;
  at: Date;
  title: string;
  body: string;
}

/** What the phone should have waiting. */
export interface Plan {
  /** Still to come, the earliest first, as many as the phone keeps. */
  upcoming: Reminder[];
  /**
   * The identifiers of those whose time has passed: one still waiting is late,
   * as Android does not keep to the minute, and is left to arrive.
   */
  passed: string[];
}

/** The phone's own notifications. */
export interface Notifier {
  /** Whether the app may notify, asking the person if it has not. */
  allow(): Promise<boolean>;
  /** Whether it may notify now, without asking. */
  allowed(): Promise<boolean>;
  /** The identifiers of what waits to arrive. */
  waiting(): Promise<string[]>;
  /** One with the identifier of one waiting takes its place. */
  schedule(reminder: Reminder): Promise<void>;
  cancel(id: string): Promise<void>;
  /** Removes what waits and what has arrived. */
  clear(): Promise<void>;
}

/** For where there is nothing to notify with. */
export const NO_NOTIFIER: Notifier = {
  allow: async () => false,
  allowed: async () => false,
  waiting: async () => [],
  schedule: async () => {},
  cancel: async () => {},
  clear: async () => {},
};

/**
 * Leaves waiting what should be, and nothing else. One the phone refuses does
 * not hold back the rest.
 */
export async function arrange(notifier: Notifier, { upcoming, passed }: Plan) {
  const wanted = new Set([...upcoming.map(({ id }) => id), ...passed]);
  for (const id of await notifier.waiting())
    if (!wanted.has(id)) await notifier.cancel(id);
  const refused: unknown[] = [];
  for (const reminder of upcoming)
    await notifier
      .schedule(reminder)
      .catch((error: unknown) => refused.push(error));
  if (refused.length > 0) throw refused[0];
}

/** The morning so many days before a `YYYY-MM-DD` day. */
function morning(day: string, before: number) {
  const [year = 0, month = 1, date = 1] = day.split("-").map(Number);
  return new Date(year, month - 1, date - before, HOUR);
}

export function remindersFor(assets: Dated[], now: number): Plan {
  const all = assets
    .filter(({ state }) => state !== "DE_BAJA")
    .flatMap(({ id, code, name, expiryDate, holder }) => {
      const title = `${code} — ${name}`;
      const expiring = expiryDate
        ? EXPIRY_DAYS.map((before) => ({
            // With its day: another day is another warning.
            id: `expiry:${id}:${expiryDate}:${before}`,
            at: morning(expiryDate, before),
            title,
            body: `${alertText({
              kind: "VENCIMIENTO",
              stage: before < 0 ? "VENCIDO" : "DIAS_30",
              referenceOn: expiryDate,
            })}.`,
          }))
        : [];
      const dueOn = holder?.dueOn;
      // A loan is late only once its day has passed.
      const late = dueOn
        ? [
            {
              id: `loan:${id}:${dueOn}`,
              at: morning(dueOn, -1),
              title,
              body: `${alertText({
                kind: "PRESTAMO",
                stage: "VENCIDO",
                referenceOn: dueOn,
              })}.`,
            },
          ]
        : [];
      return [...expiring, ...late];
    })
    .sort(
      (a, b) => a.at.getTime() - b.at.getTime() || a.id.localeCompare(b.id),
    );
  return {
    upcoming: all.filter(({ at }) => at.getTime() > now).slice(0, LIMIT),
    passed: all.filter(({ at }) => at.getTime() <= now).map(({ id }) => id),
  };
}
