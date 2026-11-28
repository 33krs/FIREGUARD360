import { Module } from "@nestjs/common";
import { InvitationAcceptanceController } from "./invitation-acceptance-controller";
import { LoginModule } from "./login-module";

/** Loaded with login. Accepting needs no outbox key, unlike issuing. */
@Module({
  imports: [LoginModule],
  controllers: [InvitationAcceptanceController],
})
export class InvitationAcceptanceModule {}
