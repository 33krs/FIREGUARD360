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
import { LoginModule } from "./login-module";
import { readPublicUrl } from "./public-url";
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
  if (!process.env.DATABASE_URL) return null;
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

export async function createApp() {
  const proxies = readLoginProxies();
  const app = await NestFactory.create<INestApplication & ExpressSettings>({
    module: AppModule,
    imports: proxies ? [LoginModule] : [],
  });
  // Without this setting Express ignores forwarded client addresses.
  if (proxies?.length) app.set("trust proxy", proxies);
  return app;
}
