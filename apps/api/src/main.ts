import type { INestApplication } from "@nestjs/common";
import { createApp } from "./app";

/** The longest a stop takes. Whatever is still running then is cut. */
const STOP_LIMIT_MS = 25_000;

/**
 * On SIGTERM or SIGINT closes in order, so a send in progress is recorded.
 * Repeats are ignored: through pnpm one Ctrl+C arrives twice.
 */
function stopOnSignals(app: INestApplication): void {
  let stopping = false;
  const stop = (): void => {
    if (stopping) return;
    stopping = true;
    setTimeout(() => process.exit(1), STOP_LIMIT_MS);
    void app.close().then(
      () => process.exit(0),
      () => process.exit(1),
    );
  };
  process.on("SIGTERM", stop).on("SIGINT", stop);
}

async function bootstrap(): Promise<void> {
  const app = await createApp({ scheduledJobs: true });
  // Before listening, which starts the sender.
  stopOnSignals(app);
  const port = Number(process.env.PORT ?? 3000);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new RangeError("PORT must be an integer between 1 and 65535");
  }
  await app.listen(port, process.env.HOST ?? "127.0.0.1");
}

void bootstrap();
