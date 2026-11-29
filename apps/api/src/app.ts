import "reflect-metadata";
import {
  Controller,
  Get,
  type INestApplication,
  Logger,
  Module,
} from "@nestjs/common";
import { APP_GUARD, NestFactory } from "@nestjs/core";
import { AccessGuard, PublicRoute } from "./access";
import { InvitationAcceptanceModule } from "./invitation-acceptance-module";
import { InvitationModule } from "./invitation-module";
import { InvitationSenderModule } from "./invitation-sender-module";
import { LoginModule } from "./login-module";
import { MemberModule } from "./member-module";
import { createConfiguredOutboxCipher } from "./outbox-encryption";
import { PendingInvitationModule } from "./pending-invitation-module";
import { readPublicUrl } from "./public-url";
import { createConfiguredSmtpMailer } from "./smtp-mailer";
import { readTrustedProxies } from "./trusted-proxies";

interface HealthResponse {
  status: string;
}

@Controller("api/v1/salud")
class HealthController {
  @Get()
  @PublicRoute()
  health(): HealthResponse {
    return { status: "ok" };
  }
}

/** The one Express method used here, so Express types are not required. */
interface ExpressSettings {
  set(setting: "trust proxy", addresses: string[]): unknown;
}

@Module({
  controllers: [HealthController],
  providers: [AccessGuard, { provide: APP_GUARD, useExisting: AccessGuard }],
})
class AppModule {}

/** Trusted proxies when login can be enabled; null keeps it disabled. */
function readLoginProxies(): string[] | null {
  if (!process.env.APP_DATABASE_URL) {
    // The owner's connection is for migrations and operator commands only.
    if (process.env.DATABASE_URL)
      Logger.warn("Login disabled: APP_DATABASE_URL is not set", "AppModule");
    return null;
  }
  // Keep health available when the login configuration is missing or invalid.
  try {
    readPublicUrl(process.env);
  } catch {
    if (process.env.APP_PUBLIC_URL) {
      Logger.warn("Login disabled: invalid APP_PUBLIC_URL", "AppModule");
    }
    return null;
  }
  try {
    return readTrustedProxies(process.env);
  } catch {
    Logger.warn("Login disabled: invalid TRUSTED_PROXIES", "AppModule");
    return null;
  }
}

/** Issuing invitations also needs the key that encrypts pending tokens. */
function canIssueInvitations(): boolean {
  try {
    createConfiguredOutboxCipher(process.env);
    return true;
  } catch {
    Logger.warn(
      "Invitations disabled: missing or invalid INVITATION_OUTBOX_ENCRYPTION_KEY",
      "AppModule",
    );
    return false;
  }
}

/** Sending queued invitations also needs complete SMTP settings. */
function canSendInvitations(): boolean {
  try {
    createConfiguredSmtpMailer(process.env);
    return true;
  } catch (error) {
    Logger.warn(
      `Invitation sending disabled: ${(error as Error).message}`,
      "AppModule",
    );
    return false;
  }
}

/** Issuing and, with SMTP, sending invitations. */
function invitationModules() {
  if (!canIssueInvitations()) return [];
  return canSendInvitations()
    ? [InvitationModule, InvitationSenderModule]
    : [InvitationModule];
}

export async function createApp() {
  const proxies = readLoginProxies();
  const modules = proxies
    ? [
        LoginModule,
        InvitationAcceptanceModule,
        PendingInvitationModule,
        MemberModule,
        ...invitationModules(),
      ]
    : [];
  const app = await NestFactory.create<INestApplication & ExpressSettings>(
    { module: AppModule, imports: modules },
    // Closing would otherwise wait for clients that never finish a request.
    { forceCloseConnections: true },
  );
  // Without this setting Express ignores forwarded client addresses.
  if (proxies?.length) app.set("trust proxy", proxies);
  return app;
}
