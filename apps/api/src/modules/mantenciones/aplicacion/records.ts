// What the use cases of maintenance share about how it is stored.
import { WAIT_LIMITS } from "../../../common/organization-scope";

// Read committed: each check made after the lock must see what the previous
// holder committed. The limits let a burst of changes wait for it.
export const options = {
  isolationLevel: "ReadCommitted" as const,
  ...WAIT_LIMITS,
};

/** A stored day as `YYYY-MM-DD`. */
export const day = (date: Date) => date.toISOString().slice(0, 10);

/** A day as `YYYY-MM-DD` as the database stores it. */
export const date = (text: string) => new Date(`${text}T00:00:00.000Z`);
