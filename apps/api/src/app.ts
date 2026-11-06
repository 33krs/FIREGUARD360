import "reflect-metadata";
import { Controller, Get, Module } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";

interface HealthResponse {
  status: string;
}

@Controller("api/v1/salud")
class HealthController {
  @Get()
  health(): HealthResponse {
    return { status: "ok" };
  }
}

@Module({ controllers: [HealthController] })
class AppModule {}

export async function createApp() {
  return NestFactory.create(AppModule);
}
