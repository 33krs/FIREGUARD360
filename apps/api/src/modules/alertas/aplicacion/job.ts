import type { Clock } from "../../../common/clock";
import { runDayAt } from "../dominio/schedule";

/** What a run is done with; the server gives it the database. */
export interface AlertsRun {
  /** The organizations that still have the run of a day to do. */
  due: (day: string) => Promise<string[]>;
  raise: (organizationId: string, day: string) => Promise<unknown>;
  failed: (organizationId: string, error: unknown) => void;
  /** True once the server is stopping: no other organization is started. */
  stopping: () => boolean;
}

/**
 * Raise the alerts of every organization that still has today's run to do. An
 * organization that fails is reported and does not hold back the others; it is
 * tried again at the next call. Answers false, so the loop that calls it waits
 * before asking again.
 */
export async function runDueOrganizations(
  clock: Clock,
  run: AlertsRun,
): Promise<false> {
  const day = runDayAt(clock());
  if (!day) return false;
  for (const organizationId of await run.due(day)) {
    if (run.stopping()) break;
    try {
      await run.raise(organizationId, day);
    } catch (error) {
      run.failed(organizationId, error);
    }
  }
  return false;
}
