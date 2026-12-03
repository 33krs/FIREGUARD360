/** Lets only so many tasks run at once; the rest wait their turn, in order. */
export interface ConcurrencyGate {
  run<T>(task: () => Promise<T>): Promise<T>;
}

export function createConcurrencyGate(limit: number): ConcurrencyGate {
  if (!Number.isInteger(limit) || limit < 1) {
    throw new Error("Invalid concurrency limit");
  }
  let running = 0;
  const waiting: Array<() => void> = [];
  // A place that is freed goes to the first one waiting, without being given
  // back in between, so nobody can slip past the queue.
  const release = () => {
    const next = waiting.shift();
    if (next) next();
    else running -= 1;
  };
  return {
    async run(task) {
      if (running >= limit) {
        await new Promise<void>((resolve) => waiting.push(resolve));
      } else {
        running += 1;
      }
      try {
        return await task();
      } finally {
        release();
      }
    },
  };
}

/** Takes in only so many at once and turns the rest away: there is no queue. */
export interface Admission {
  /** Takes a place and returns what gives it back, or null when none is left. */
  enter(): (() => void) | null;
}

export function createAdmission(limit: number): Admission {
  if (!Number.isInteger(limit) || limit < 1) {
    throw new Error("Invalid admission limit");
  }
  let taken = 0;
  return {
    enter() {
      if (taken >= limit) return null;
      taken += 1;
      let left = false;
      return () => {
        if (left) return;
        left = true;
        taken -= 1;
      };
    },
  };
}
