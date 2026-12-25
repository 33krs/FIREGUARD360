import {
  Inject,
  Injectable,
  Logger,
  Module,
  type OnApplicationBootstrap,
  type OnModuleDestroy,
} from "@nestjs/common";
import type { PrismaClient } from "../../../generated/prisma/client";
import { purgeAccessEvents } from "../aplicacion/access-log";
import { LoginModule } from "./login-module";

const DAY_MS = 24 * 60 * 60_000;

@Injectable()
class AccessLogPurge implements OnApplicationBootstrap, OnModuleDestroy {
  private timer?: ReturnType<typeof setInterval>;
  private running: Promise<void> = Promise.resolve();

  constructor(@Inject("LOGIN_DATABASE") private readonly db: PrismaClient) {}

  /** At start and once a day after it; a failure waits for the next one. */
  onApplicationBootstrap(): void {
    const purge = (): void => {
      this.running = purgeAccessEvents(this.db).catch((error: unknown) => {
        // Only the name: the message may quote the connection.
        const name = error instanceof Error ? error.name : "unknown error";
        Logger.error(`Old access records were kept (${name})`, "AccessLog");
      });
    };
    purge();
    this.timer = setInterval(purge, DAY_MS);
  }

  /** Runs before the database disconnects, so the purge in progress ends. */
  async onModuleDestroy(): Promise<void> {
    clearInterval(this.timer);
    await this.running;
  }
}

/** Loaded with login, and only by the server. */
@Module({ imports: [LoginModule], providers: [AccessLogPurge] })
export class AccessLogJobModule {}
