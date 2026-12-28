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

/** The phone's own notifications. */
export interface Notifier {
  /** Whether the app may notify, asking the person if it has not. */
  allow(): Promise<boolean>;
  /** Whether it may notify now, without asking. */
  allowed(): Promise<boolean>;
  /** Drops what was scheduled and schedules these instead. */
  replace(reminders: Reminder[]): Promise<void>;
}

/** For where there is nothing to notify with. */
export const NO_NOTIFIER: Notifier = {
  allow: async () => false,
  allowed: async () => false,
  replace: async () => {},
};

/** The morning so many days before a `YYYY-MM-DD` day. */
function morning(day: string, before: number) {
  const [year = 0, month = 1, date = 1] = day.split("-").map(Number);
  return new Date(year, month - 1, date - before, HOUR);
}

/** What is still to come, the earliest first. */
export function remindersFor(assets: Dated[], now: number): Reminder[] {
  return assets
    .filter(({ state }) => state !== "DE_BAJA")
    .flatMap(({ id, code, name, expiryDate, holder }) => {
      const title = `${code} — ${name}`;
      const expiring = expiryDate
        ? EXPIRY_DAYS.map((before) => ({
            id: `expiry:${id}:${before}`,
            at: morning(expiryDate, before),
            title,
            body: `${alertText({
              kind: "VENCIMIENTO",
              stage: before < 0 ? "VENCIDO" : `DIAS_${before}`,
              referenceOn: expiryDate,
            })}.`,
          }))
        : [];
      const dueOn = holder?.dueOn;
      // A loan is late only once its day has passed.
      const late = dueOn
        ? [
            {
              id: `loan:${id}`,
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
    .filter(({ at }) => at.getTime() > now)
    .sort((a, b) => a.at.getTime() - b.at.getTime() || a.id.localeCompare(b.id))
    .slice(0, LIMIT);
}
