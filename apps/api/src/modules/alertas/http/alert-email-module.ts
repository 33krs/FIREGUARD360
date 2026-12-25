import {
  Inject,
  Injectable,
  Logger,
  Module,
  type OnApplicationBootstrap,
  type OnModuleDestroy,
} from "@nestjs/common";
import type { PrismaClient } from "../../../generated/prisma/client";
import { readPublicUrl } from "../../../common/public-url";
import { LoginModule } from "../../identidad";
import {
  createConfiguredSmtpMailer,
  startSendLoop,
} from "../../organizaciones";
import { deliverAlertEmail } from "../aplicacion/delivery";
import { buildAlertMessage } from "../aplicacion/message";
import { reportFailure } from "./report-failure";

/** How long the sender waits once nothing is due. */
const IDLE_MS = 10_000;

@Injectable()
class AlertEmailSender implements OnApplicationBootstrap, OnModuleDestroy {
  private stop?: () => Promise<void>;

  constructor(@Inject("LOGIN_DATABASE") private readonly db: PrismaClient) {}

  onApplicationBootstrap(): void {
    const mailer = createConfiguredSmtpMailer(process.env);
    const publicUrl = readPublicUrl(process.env);
    this.stop = startSendLoop(
      () =>
        deliverAlertEmail(
          this.db,
          mailer,
          (summary) => buildAlertMessage(publicUrl, summary),
          ({ emailId, reason }) =>
            Logger.warn(
              `Alert email ${emailId} was not sent: ${reason}`,
              "AlertEmailSender",
            ),
        ),
      (error) =>
        reportFailure("AlertEmailSender", "Alert email sending failed", error),
      IDLE_MS,
    );
  }

  /** Runs before the database disconnects, so a send in progress is recorded. */
  async onModuleDestroy(): Promise<void> {
    await this.stop?.();
  }
}

/** Loaded only by the server, with login and complete SMTP settings. */
@Module({ imports: [LoginModule], providers: [AlertEmailSender] })
export class AlertEmailModule {}
