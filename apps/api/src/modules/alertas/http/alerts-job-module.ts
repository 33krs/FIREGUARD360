import {
  Inject,
  Injectable,
  Module,
  type OnApplicationBootstrap,
  type OnModuleDestroy,
} from "@nestjs/common";
import type { PrismaClient } from "../../../generated/prisma/client";
import { systemClock } from "../../../common/clock";
import { LoginModule } from "../../identidad";
import { startSendLoop } from "../../organizaciones";
import { runDueOrganizations } from "../aplicacion/job";
import { organizationsDue, raiseAlerts } from "../aplicacion/raise";
import { reportFailure } from "./report-failure";

/** How often the job looks whether a run is due. */
const IDLE_MS = 60_000;

@Injectable()
class AlertsJob implements OnApplicationBootstrap, OnModuleDestroy {
  private stop?: () => Promise<void>;
  private stopping = false;

  constructor(@Inject("LOGIN_DATABASE") private readonly db: PrismaClient) {}

  onApplicationBootstrap(): void {
    this.stop = startSendLoop(
      () =>
        runDueOrganizations(systemClock, {
          due: (day) => organizationsDue(this.db, day),
          raise: (organizationId, day) =>
            raiseAlerts(this.db, organizationId, day),
          failed: (organizationId, error) =>
            reportFailure(
              "AlertsJob",
              `Alerts were not raised for organization ${organizationId}`,
              error,
            ),
          stopping: () => this.stopping,
        }),
      (error) => reportFailure("AlertsJob", "Alerts were not raised", error),
      IDLE_MS,
    );
  }

  /** Runs before the database disconnects, so the run in progress ends. */
  async onModuleDestroy(): Promise<void> {
    this.stopping = true;
    await this.stop?.();
  }
}

/** Loaded with login, and only by the server: tests run the job themselves. */
@Module({ imports: [LoginModule], providers: [AlertsJob] })
export class AlertsJobModule {}
