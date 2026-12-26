import "reflect-metadata";
import {
  Controller,
  Get,
  type INestApplication,
  Logger,
  Module,
} from "@nestjs/common";
import { APP_GUARD, NestFactory } from "@nestjs/core";
import {
  AlertEmailModule,
  AlertsJobModule,
  AlertsModule,
} from "./modules/alertas";
import {
  AccessGuard,
  AccessLogJobModule,
  PublicRoute,
  LoginModule,
} from "./modules/identidad";
import {
  InvitationAcceptanceModule,
  InvitationModule,
  InvitationSenderModule,
  MemberModule,
  createConfiguredOutboxCipher,
  PendingInvitationModule,
  PersonModule,
  PlaceModule,
  SessionModule,
  createConfiguredSmtpMailer,
} from "./modules/organizaciones";
import {
  AssetModule,
  CategoryModule,
  PhotoModule,
  readObjectStorageSettings,
} from "./modules/inventario";
import { ExportModule, ImportModule } from "./modules/importacion";
import { DiscrepancyModule } from "./modules/discrepancias";
import { MaintenanceModule } from "./modules/mantenciones";
import { MovementModule } from "./modules/movimientos";
import { LabelModule, ValuationModule } from "./modules/reportes";
import { readPublicUrl } from "./common/public-url";
import { readTrustedProxies } from "./common/trusted-proxies";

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

/** Sending email also needs complete SMTP settings. */
function canSendMail(disabled: string): boolean {
  try {
    createConfiguredSmtpMailer(process.env);
    return true;
  } catch (error) {
    Logger.warn(`${disabled}: ${(error as Error).message}`, "AppModule");
    return false;
  }
}

/** Photos also need complete object storage settings. */
function canStorePhotos(): boolean {
  try {
    readObjectStorageSettings(process.env);
    return true;
  } catch (error) {
    // The error names the setting, never its value.
    Logger.warn(`Photos disabled: ${(error as Error).message}`, "AppModule");
    return false;
  }
}

/** Issuing and, with SMTP, sending invitations. */
function invitationModules() {
  if (!canIssueInvitations()) return [];
  return canSendMail("Invitation sending disabled")
    ? [InvitationModule, InvitationSenderModule]
    : [InvitationModule];
}

/**
 * The daily alerts and, with SMTP, their summary email. Scheduled jobs run only
 * when asked for: the server does, and a test of the routes does not. Loaded,
 * like every module, only with login enabled, which already requires a valid
 * APP_PUBLIC_URL: the email's link needs no check of its own.
 */
function alertModules() {
  return canSendMail("Alert email disabled")
    ? [AlertsJobModule, AlertEmailModule]
    : [AlertsJobModule];
}

export async function createApp({ scheduledJobs = false } = {}) {
  const proxies = readLoginProxies();
  const modules = proxies
    ? [
        LoginModule,
        SessionModule,
        InvitationAcceptanceModule,
        PendingInvitationModule,
        MemberModule,
        PersonModule,
        PlaceModule,
        CategoryModule,
        AssetModule,
        MovementModule,
        MaintenanceModule,
        DiscrepancyModule,
        AlertsModule,
        LabelModule,
        ValuationModule,
        ExportModule,
        ImportModule,
        ...(canStorePhotos() ? [PhotoModule] : []),
        ...invitationModules(),
        ...(scheduledJobs ? [AccessLogJobModule, ...alertModules()] : []),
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
