import { Module } from "@nestjs/common";
import { InvitationController } from "./invitation-controller";
import { LoginModule } from "./login-module";
import { createConfiguredOutboxCipher } from "./outbox-encryption";

/** Loaded only with login and a valid outbox key. */
@Module({
  imports: [LoginModule],
  controllers: [InvitationController],
  providers: [
    {
      provide: "OUTBOX_CIPHER",
      useFactory: () => createConfiguredOutboxCipher(process.env),
    },
  ],
})
export class InvitationModule {}
