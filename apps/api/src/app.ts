import "reflect-metadata";
import { Controller, Get, Module } from "@nestjs/common";
import { APP_GUARD, NestFactory } from "@nestjs/core";
import { AccessGuard, PublicRoute } from "./access";
import { LoginModule } from "./login-module";
import { readPublicUrl } from "./public-url";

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

@Module({
  controllers: [HealthController],
  providers: [{ provide: APP_GUARD, useClass: AccessGuard }],
})
class AppModule {}

export async function createApp() {
  let loginConfigured = false;
  if (process.env.DATABASE_URL) {
    try {
      readPublicUrl(process.env);
      loginConfigured = true;
    } catch {
      // Keep health available when the public URL is missing or invalid.
    }
  }
  return NestFactory.create({
    module: AppModule,
    imports: loginConfigured ? [LoginModule] : [],
  });
}
