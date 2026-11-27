import {
  Inject,
  Injectable,
  Module,
  type OnApplicationShutdown,
} from "@nestjs/common";
import type { PrismaClient } from "./generated/prisma/client";
import { createDatabaseClient } from "./database";
import { LoginController } from "./login-controller";
import { LogoutController } from "./logout-controller";
import { readPublicUrl } from "./public-url";

@Injectable()
export class LoginDatabaseLifecycle implements OnApplicationShutdown {
  constructor(
    @Inject("LOGIN_DATABASE")
    private readonly db: Pick<PrismaClient, "$disconnect">,
  ) {}

  async onApplicationShutdown(): Promise<void> {
    await this.db.$disconnect();
  }
}

/** Login remains protected by the global access guard until exposure is authorized. */
@Module({
  controllers: [LoginController, LogoutController],
  exports: ["LOGIN_DATABASE"],
  providers: [
    {
      provide: "LOGIN_DATABASE",
      useFactory: () => {
        readPublicUrl(process.env);
        return createDatabaseClient(process.env.DATABASE_URL ?? "");
      },
    },
    LoginDatabaseLifecycle,
  ],
})
export class LoginModule {}
