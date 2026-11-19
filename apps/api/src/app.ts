import "reflect-metadata";
import { Controller, Get, Module } from "@nestjs/common";
import { APP_GUARD, NestFactory } from "@nestjs/core";
import { AccessGuard, PublicRoute } from "./access";
import { LoginModule } from "./login-module";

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
  return NestFactory.create({
    module: AppModule,
    imports:
      process.env.DATABASE_URL && process.env.APP_PUBLIC_URL
        ? [LoginModule]
        : [],
  });
}
