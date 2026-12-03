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
