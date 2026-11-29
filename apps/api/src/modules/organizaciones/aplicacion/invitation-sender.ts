/**
 * Call `deliver` until nothing is due, wait, and repeat. The returned function
 * stops the loop once the delivery in progress, if any, has finished.
 */
export function startSendLoop(
  deliver: () => Promise<boolean>,
  onError: (error: unknown) => void,
  idleMs: number,
): () => Promise<void> {
  let stopped = false;
  let wake = (): void => {};
  const done = (async () => {
    while (!stopped) {
      try {
        while (!stopped && (await deliver()));
      } catch (error) {
        onError(error);
      }
      if (stopped) break;
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, idleMs);
        wake = () => {
          clearTimeout(timer);
          resolve();
        };
      });
    }
  })();
  return () => {
    stopped = true;
    wake();
    return done;
  };
}
