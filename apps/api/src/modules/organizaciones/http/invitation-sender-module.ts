import {
  Inject,
  Injectable,
  Logger,
  Module,
  type OnApplicationBootstrap,
  type OnModuleDestroy,
} from "@nestjs/common";
import type { PrismaClient } from "../../../generated/prisma/client";
import { deliverInvitation } from "../aplicacion/invitation-delivery";
import { buildInvitationMessage } from "../aplicacion/invitation-message";
import { startSendLoop } from "../aplicacion/invitation-sender";
import { LoginModule } from "../../identidad";
import { createConfiguredOutboxCipher } from "../infraestructura/outbox-encryption";
import { readPublicUrl } from "../../../common/public-url";
import { createConfiguredSmtpMailer } from "../infraestructura/smtp-mailer";

/** How long the sender waits once nothing is due. */
const IDLE_MS = 5000;

@Injectable()
class InvitationSender implements OnApplicationBootstrap, OnModuleDestroy {
  private stop?: () => Promise<void>;

  constructor(@Inject("LOGIN_DATABASE") private readonly db: PrismaClient) {}

  onApplicationBootstrap(): void {
    const cipher = createConfiguredOutboxCipher(process.env);
    const mailer = createConfiguredSmtpMailer(process.env);
    const publicUrl = readPublicUrl(process.env);
    this.stop = startSendLoop(
      () =>
        deliverInvitation(
          this.db,
          cipher,
          mailer,
          (invitation) => buildInvitationMessage(publicUrl, invitation),
          ({ invitationId, reason }) =>
            Logger.warn(
              `Invitation ${invitationId} was not sent: ${reason}`,
              "InvitationSender",
            ),
        ),
      (error) => {
        // The message of a database error can quote stored values.
        const { code, name } = error as { code?: string; name?: string };
        Logger.error(
          `Invitation sending failed: ${code ?? name}`,
          "InvitationSender",
        );
      },
      IDLE_MS,
    );
  }

  /** Runs before the database disconnects, so a send in progress is recorded. */
  async onModuleDestroy(): Promise<void> {
    await this.stop?.();
  }
}

/** Loaded only with login, a valid outbox key and complete SMTP settings. */
@Module({ imports: [LoginModule], providers: [InvitationSender] })
export class InvitationSenderModule {}
