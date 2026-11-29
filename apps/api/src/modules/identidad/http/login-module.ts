import {
  Inject,
  Injectable,
  Module,
  type OnApplicationShutdown,
} from "@nestjs/common";
import { ThrottlerModule } from "@nestjs/throttler";
import type { PrismaClient } from "../../../generated/prisma/client";
import { createDatabaseClient } from "../../../common/database";
import { LoginController } from "./login-controller";
import { LogoutController } from "./logout-controller";
import { readPublicUrl } from "../../../common/public-url";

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

/** Login is public; its route limits the requests of each client address. */
@Module({
  imports: [ThrottlerModule.forRoot([{ ttl: 60_000, limit: 10 }])],
  controllers: [LoginController, LogoutController],
  exports: ["LOGIN_DATABASE"],
  providers: [
    {
      provide: "LOGIN_DATABASE",
      useFactory: () => {
        readPublicUrl(process.env);
        // A user that row-level security restricts, never the tables' owner.
        return createDatabaseClient(process.env.APP_DATABASE_URL ?? "");
      },
    },
    LoginDatabaseLifecycle,
  ],
})
export class LoginModule {}
