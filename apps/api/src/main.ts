import { createApp } from "./app";

async function bootstrap(): Promise<void> {
  const app = await createApp();
  const port = Number(process.env.PORT ?? 3000);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new RangeError("PORT must be an integer between 1 and 65535");
  }
  await app.listen(port, process.env.HOST ?? "127.0.0.1");
}

void bootstrap();
